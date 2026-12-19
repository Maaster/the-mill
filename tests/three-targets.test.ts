import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, deriveCardCharacteristics } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SV1: a spell with three targets (Cone of Flame, Serpentine Spike, Bounty of
// Might, Arm the Cathars, Dissection Practice, Incremental Growth): each is
// chosen as the spell is cast (601.2c), "another target" and "a third target"
// are different objects (115.3), and each part is checked on its own as the
// spell resolves (608.2b).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cone of Flame', 'Serpentine Spike', 'Bounty of Might', 'Arm the Cathars',
    'Dissection Practice', 'Incremental Growth', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Grizzly Bears', 'my-bears', 1))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Hill Giant', 'giant', 2), copy('Craw Wurm', 'wurm', 2))
  const cast = (spell: string, targets: Record<string, unknown>) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  const zoneOf = (id: string) => seats.flatMap((seat) => ['battlefieldCards', 'graveyardCards', 'exileCards', 'handCards']
    .filter((zone) => seat[zone].some((entry: any) => entry.id === id)).map((zone) => `${seat.id}:${zone}`))[0]
  const derived = (id: string) => deriveCardCharacteristics(permanent(id), state.continuousEffects, seats, state) as any
  const size = (id: string) => `${derived(id).power}/${derived(id).toughness}`
  return { seats, state, copy, cast, resolve, permanent, zoneOf, derived, size }
}

describe('three targets (SV1)', () => {
  it('deals 1, 2 and 3 damage to three different targets, a player among them (Cone of Flame)', () => {
    const game = board()
    const cast = game.cast('Cone of Flame', { targetSeatId: 2, secondTargetCardId: 'bears', thirdTargetCardId: 'giant' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack[0].targets).toMatchObject([{ seatId: 2 }, { cardId: 'bears' }, { cardId: 'giant' }])
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.zoneOf('bears')).toBe('2:graveyardCards')
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
  })

  it('refuses the same object twice, a missing third target and a fourth (Cone of Flame)', () => {
    const game = board()
    expect(game.cast('Cone of Flame', { targetCardId: 'bears', secondTargetCardId: 'giant', thirdTargetCardId: 'bears' }).ok).toBe(false)
    expect(game.cast('Cone of Flame', { targetSeatId: 2, secondTargetSeatId: 2, thirdTargetCardId: 'giant' }).ok).toBe(false)
    expect(game.cast('Cone of Flame', { targetCardId: 'bears', secondTargetCardId: 'giant' }).ok).toBe(false)
    expect(game.cast('Bounty of Might', { targetCardId: 'bears' }).ok).toBe(false)
  })

  it('still deals the other parts when one target is gone (608.2b)', () => {
    const game = board()
    expect(game.cast('Cone of Flame', { targetCardId: 'bears', secondTargetCardId: 'giant', thirdTargetSeatId: 2 }).ok).toBe(true)
    game.seats[1].graveyardCards.push(...game.seats[1].battlefieldCards.splice(1, 1))
    game.resolve()
    expect(game.permanent('bears').damageMarked).toBe(1)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('exiles the creatures it damaged that would die this turn (Serpentine Spike)', () => {
    const game = board()
    const cast = game.cast('Serpentine Spike', { targetCardId: 'bears', secondTargetCardId: 'giant', thirdTargetCardId: 'wurm' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // 2 to the 2/2 and 3 to the 3/3 kill them: exiled; 4 to the 6/4 Wurm too.
    expect(game.zoneOf('bears')).toBe('2:exileCards')
    expect(game.zoneOf('giant')).toBe('2:exileCards')
    expect(game.zoneOf('wurm')).toBe('2:exileCards')
  })

  it('may choose the same creature for each "target creature" (Bounty of Might, 115.3)', () => {
    const game = board()
    const cast = game.cast('Bounty of Might', { targetCardId: 'my-bears', secondTargetCardId: 'my-bears', thirdTargetCardId: 'my-bears' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.size('my-bears')).toBe('11/11')
  })

  it('pumps one, two or three different creatures with vigilance (Arm the Cathars)', () => {
    const game = board()
    expect(game.cast('Arm the Cathars', { targetCardId: 'my-bears', secondTargetCardId: 'my-bears' }).ok).toBe(false)
    const cast = game.cast('Arm the Cathars', { targetCardId: 'my-bears' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.state.stack[0].targets).toHaveLength(1)
    game.resolve()
    expect(game.size('my-bears')).toBe('5/5')
    expect(game.derived('my-bears').keywords).toContain('Vigilance')
    const all = board()
    expect(all.cast('Arm the Cathars', { targetCardId: 'my-bears', secondTargetCardId: 'bears', thirdTargetCardId: 'giant' }).ok).toBe(true)
    all.resolve()
    expect(['my-bears', 'bears', 'giant'].map(all.size)).toEqual(['5/5', '4/4', '4/4'])
    expect(['my-bears', 'bears', 'giant'].every((id) => all.derived(id).keywords.includes('Vigilance'))).toBe(true)
  })

  it('drains the opponent and leaves unchosen creature targets alone (Dissection Practice)', () => {
    const game = board()
    const cast = game.cast('Dissection Practice', { targetSeatId: 2, thirdTargetCardId: 'bears' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(19)
    expect(game.seats[0].lifeTotal).toBe(21)
    expect(game.size('bears')).toBe('1/1')
    expect(game.size('my-bears')).toBe('2/2')
  })

  it('puts 1, 2 and 3 counters on three different creatures (Incremental Growth)', () => {
    const game = board()
    expect(game.cast('Incremental Growth', { targetCardId: 'my-bears', secondTargetCardId: 'bears', thirdTargetCardId: 'giant' }).ok).toBe(true)
    game.resolve()
    expect(['my-bears', 'bears', 'giant'].map((id) => game.permanent(id).plusOneCounters ?? 0)).toEqual([1, 2, 3])
  })

  it('tells the client about the three targets', () => {
    const game = board()
    const summary = getCardSpellSummary(game.copy('Arm the Cathars', 'arm', 1), game.seats, game.state, 1)
    expect(summary.pairedTargetRequirements).toEqual([{ requireCreature: true },
      { requireCreature: true, requireDifferentTarget: true, optional: true },
      { requireCreature: true, requireDifferentTarget: true, optional: true }])
    expect(summary.targetCount).toBeUndefined()
  })
})
