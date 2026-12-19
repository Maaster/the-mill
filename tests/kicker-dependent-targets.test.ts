import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getCardSpellSummary } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SV2: a target the spell has only when kicked (Goblin Barrage, Jilt, Urborg
// Repossession, Unstable Footing, Probe), or a different target when kicked
// (Tear Asunder, Bloodchief's Thirst). The kicker is announced before targets
// are chosen (601.2b-c); a part about an absent target does nothing.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Goblin Barrage', 'Jilt', 'Urborg Repossession', 'Unstable Footing', 'Probe',
    'Tear Asunder', "Bloodchief's Thirst", 'Grizzly Bears', 'Hill Giant', 'Sol Ring', 'Ornithopter', 'Island'])
})

function board() {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy('Ornithopter', 'thopter', 1))
  seats[0].graveyardCards.push(copy('Grizzly Bears', 'dead-bears', 1), copy('Sol Ring', 'dead-ring', 1))
  seats[0].mainDeck.push(...['a', 'b', 'c'].map((suffix) => copy('Island', `island-${suffix}`, 1)))
  seats[1].battlefieldCards.push(copy('Grizzly Bears', 'bears', 2), copy('Hill Giant', 'giant', 2), copy('Sol Ring', 'ring', 2))
  seats[1].handCards.push(copy('Island', 'their-island-1', 2), copy('Island', 'their-island-2', 2))
  const cast = (spell: string, targets: Record<string, unknown>, costs?: Record<string, unknown>) => {
    const card = copy(spell, `${spell}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities,
      costs ? { costs } : {}) as any
  }
  const kicked = { optional: ['kicker'] }
  const resolve = () => { while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  const zoneOf = (id: string) => seats.flatMap((seat) => ['battlefieldCards', 'graveyardCards', 'exileCards', 'handCards']
    .filter((zone) => seat[zone].some((entry: any) => entry.id === id)).map((zone) => `${seat.id}:${zone}`))[0]
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  return { seats, state, copy, cast, kicked, resolve, zoneOf, permanent }
}

describe('a target chosen only when kicked (SV2)', () => {
  it('deals 4 damage to the creature only, unkicked, and refuses a second target (Goblin Barrage)', () => {
    const game = board()
    expect(game.cast('Goblin Barrage', { targetCardId: 'giant', secondTargetSeatId: 2 }).ok).toBe(false)
    const cast = game.cast('Goblin Barrage', { targetCardId: 'giant' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
    expect(game.seats[1].lifeTotal).toBe(20)
  })

  it('needs the second target when kicked by sacrificing an artifact (Goblin Barrage)', () => {
    const game = board()
    const payment = { ...game.kicked, payments: [{ cardIds: ['thopter'] }] }
    expect(game.cast('Goblin Barrage', { targetCardId: 'giant' }, payment).ok).toBe(false)
    const cast = game.cast('Goblin Barrage', { targetCardId: 'giant', secondTargetSeatId: 2 }, payment)
    expect(cast.ok, cast.error).toBe(true)
    expect(game.zoneOf('thopter')).toBe('1:graveyardCards')
    game.resolve()
    expect(game.zoneOf('giant')).toBe('2:graveyardCards')
    expect(game.seats[1].lifeTotal).toBe(16)
  })

  it('deals 2 damage to another creature when kicked (Jilt)', () => {
    const game = board()
    expect(game.cast('Jilt', { targetCardId: 'giant', secondTargetCardId: 'giant' }, game.kicked).ok).toBe(false)
    const cast = game.cast('Jilt', { targetCardId: 'giant', secondTargetCardId: 'bears' }, game.kicked)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.zoneOf('giant')).toBe('2:handCards')
    expect(game.zoneOf('bears')).toBe('2:graveyardCards')
  })

  it('returns a second permanent card when kicked and always gains 2 life (Urborg Repossession)', () => {
    const game = board()
    const cast = game.cast('Urborg Repossession', { targetCardId: 'dead-bears', secondTargetCardId: 'dead-ring' }, game.kicked)
    expect(cast.ok, cast.error).toBe(true)
    // The creature card leaves the graveyard first: its part does nothing; the rest happens (608.2b).
    game.seats[0].exileCards.push(game.seats[0].graveyardCards.shift())
    game.resolve()
    expect(game.zoneOf('dead-ring')).toBe('1:handCards')
    expect(game.seats[0].lifeTotal).toBe(22)
  })

  it('makes damage unpreventable, and deals 5 only when kicked (Unstable Footing)', () => {
    const game = board()
    expect(game.cast('Unstable Footing', { targetCardIds: [], targetSeatIds: [2] }).ok).toBe(false)
    expect(game.cast('Unstable Footing', {}).ok).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(20)
    expect(game.state.playerEffects.some((effect: any) => effect.kind === 'damageCantBePrevented')).toBe(true)
    const kicked = board()
    expect(kicked.cast('Unstable Footing', {}, kicked.kicked).ok).toBe(false)
    const cast = kicked.cast('Unstable Footing', { targetCardIds: [], targetSeatIds: [2] }, kicked.kicked)
    expect(cast.ok, cast.error).toBe(true)
    kicked.resolve()
    expect(kicked.seats[1].lifeTotal).toBe(15)
  })

  it('makes the target player discard only when kicked (Probe)', () => {
    const game = board()
    expect(game.cast('Probe', { targetSeatIds: [2] }).ok).toBe(false)
    expect(game.cast('Probe', {}).ok).toBe(true)
    // Draw three, then discard two: a discard decision for the caster.
    expect(game.state.stack).toHaveLength(1)
    const kicked = board()
    const cast = kicked.cast('Probe', { targetSeatIds: [2] }, kicked.kicked)
    expect(cast.ok, cast.error).toBe(true)
    expect(kicked.state.stack[0].targets).toMatchObject([{ seatId: 2 }])
  })
})

describe('a different target when kicked (SV2)', () => {
  it('exiles an artifact unkicked, and a creature only when kicked (Tear Asunder)', () => {
    const game = board()
    expect(game.cast('Tear Asunder', { targetCardId: 'bears' }).ok).toBe(false)
    expect(game.cast('Tear Asunder', { targetCardId: 'ring', secondTargetCardId: 'bears' }).ok).toBe(false)
    expect(game.cast('Tear Asunder', { targetCardId: 'ring' }).ok).toBe(true)
    game.resolve()
    expect(game.zoneOf('ring')).toBe('2:exileCards')
    const kicked = board()
    expect(kicked.cast('Tear Asunder', { targetCardId: 'ring', secondTargetCardId: 'bears' }, kicked.kicked).ok).toBe(false)
    const cast = kicked.cast('Tear Asunder', { secondTargetCardId: 'bears' }, kicked.kicked)
    expect(cast.ok, cast.error).toBe(true)
    kicked.resolve()
    expect(kicked.zoneOf('bears')).toBe('2:exileCards')
    expect(kicked.zoneOf('ring')).toBe('2:battlefieldCards')
  })

  it('destroys a creature with mana value 2 or less, or any creature when kicked (Bloodchief\'s Thirst)', () => {
    const game = board()
    expect(game.cast("Bloodchief's Thirst", { targetCardId: 'giant' }).ok).toBe(false)
    const kicked = board()
    const cast = kicked.cast("Bloodchief's Thirst", { secondTargetCardId: 'giant' }, kicked.kicked)
    expect(cast.ok, cast.error).toBe(true)
    kicked.resolve()
    expect(kicked.zoneOf('giant')).toBe('2:graveyardCards')
  })

  it('tells the client which targets depend on the kicker', () => {
    const game = board()
    const summary = getCardSpellSummary(game.copy('Tear Asunder', 'asunder', 1), game.seats, game.state, 1)
    expect(summary.pairedTargetRequirements).toMatchObject([{ optional: true, unlessKicked: true },
      { optional: true, onlyIfKicked: true }])
    const footing = getCardSpellSummary(game.copy('Unstable Footing', 'footing', 1), game.seats, game.state, 1)
    expect(footing.targetCount).toEqual({ min: 0, max: 1 })
  })
})
