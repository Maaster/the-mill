import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { beginTurn, declareBlocker, resolveCombatDamage } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Effects for the turn (EF1): "assigns no combat damage this turn", "can't be
// regenerated this turn", "doesn't untap during your next untap step",
// "target creature can't block this creature this turn", "you may play an
// additional land this turn", "can't play lands / cast spells this turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Keeper of Tresserhorn', 'Hurr Jackal', 'Murder', 'Grizzly Bears',
    "Bontu's Last Reckoning", 'Forest', 'Arbalest Elite', 'Spin Engine', 'Gingerbrute', 'Explore', 'Turf Wound',
    'Silence', 'Shock'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => ({ ...structuredClone(cards.get('Forest')), id: `library-${id}-${index}`,
      ownerSeatId: id })),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1, extra: Record<string, unknown> = {}) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0, ...extra }
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const resolveAll = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const more = resolved.events ?? []
      queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}, seatId = 1) => {
    const spell = { ...structuredClone(cards.get(name)), id: `spell-${name}`, ownerSeatId: seatId }
    seats[seatId - 1].handCards.push(spell)
    const response: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets)
    if (response.ok) resolveAll(response.events ?? [])
    return response
  }
  const activate = (cardId: string, targetCardId?: string) => {
    const response: any = activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
    expect(response.ok, response.error).toBe(true)
    resolveAll(response.events ?? [])
  }
  const hand = (name: string, id: string, seatId = 1) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId }
    seats[seatId - 1].handCards.push(card)
    return card
  }
  return { seats, state, put, resolveAll, cast, activate, hand }
}

describe('effects for the turn', () => {
  it('assigns no combat damage and makes the defending player lose 2 life (Keeper of Tresserhorn)', () => {
    const game = table()
    game.put('Keeper of Tresserhorn', 'keeper')
    game.state.attackers = [{ cardId: 'keeper', defenderSeatId: 2 }]
    game.resolveAll([{ type: 'attacker-unblocked', cardId: 'keeper', seatId: 1, defenderSeatId: 2, targetSeatId: 2 }])
    expect(game.seats[1].lifeTotal).toBe(18)
    Object.assign(game.state, { step: 'combatDamage' })
    resolveCombatDamage(game.seats, game.state)
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('makes the target unable to be regenerated this turn (Hurr Jackal)', () => {
    const game = table()
    game.put('Hurr Jackal', 'jackal')
    const bear = game.put('Grizzly Bears', 'bear', 2, { regenerationShields: 1 })
    game.activate('jackal', 'bear')
    expect(game.cast('Murder', { targetCardId: 'bear' }).ok).toBe(true)
    expect(game.seats[1].battlefieldCards).not.toContain(bear)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('bear')
  })

  it('still regenerates a creature without the effect (Murder)', () => {
    const game = table()
    game.put('Grizzly Bears', 'bear', 2, { regenerationShields: 1 })
    expect(game.cast('Murder', { targetCardId: 'bear' }).ok).toBe(true)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('keeps your lands tapped during your next untap step, also one played later (Bontu\'s Last Reckoning)', () => {
    const game = table()
    const forest = game.put('Forest', 'forest', 1, { rotation: 90 })
    expect(game.cast("Bontu's Last Reckoning").ok).toBe(true)
    const later = game.hand('Forest', 'later-forest')
    expect(playBasicLand(game.seats, game.state, 1, later.id).ok).toBe(true)
    const played = game.seats[0].battlefieldCards.find((card: any) => card.id === 'later-forest')
    played.rotation = 90
    Object.assign(game.state, beginTurn(game.seats, game.state, 2))
    expect(forest.rotation).toBe(90)
    Object.assign(game.state, beginTurn(game.seats, game.state, 1))
    expect(forest.rotation).toBe(90)
    expect(played.rotation).toBe(90)
    // Only the next untap step.
    Object.assign(game.state, beginTurn(game.seats, game.state, 2))
    Object.assign(game.state, beginTurn(game.seats, game.state, 1))
    expect(forest.rotation).toBe(0)
  })

  it('does not untap during your next untap step (Arbalest Elite)', () => {
    const game = table()
    const elite = game.put('Arbalest Elite', 'elite')
    game.put('Grizzly Bears', 'bear', 2)
    game.state.attackers = [{ cardId: 'bear', defenderSeatId: 1 }]
    game.activate('elite', 'bear')
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    game.state.attackers = []
    Object.assign(game.state, beginTurn(game.seats, game.state, 1))
    expect(elite.rotation).toBe(90)
    Object.assign(game.state, beginTurn(game.seats, game.state, 1))
    expect(elite.rotation).toBe(0)
  })

  it('keeps the target creature from blocking this creature only (Spin Engine)', () => {
    const game = table()
    game.put('Spin Engine', 'engine')
    game.put('Grizzly Bears', 'bear', 2)
    game.put('Grizzly Bears', 'other-bear', 2)
    game.activate('engine', 'bear')
    Object.assign(game.state, { step: 'declareBlockers', activeSeatId: 1, prioritySeatId: 2,
      attackers: [{ cardId: 'engine', defenderSeatId: 2 }], blockers: [] })
    expect((declareBlocker(game.seats, game.state, 2, 'bear', 'engine') as any).ok).toBe(false)
    expect((declareBlocker(game.seats, game.state, 2, 'other-bear', 'engine') as any).ok).toBe(true)
  })

  it('can\'t be blocked this turn except by creatures with haste (Gingerbrute)', () => {
    const game = table()
    game.put('Gingerbrute', 'brute')
    game.put('Grizzly Bears', 'bear', 2)
    game.activate('brute')
    Object.assign(game.state, { step: 'declareBlockers', activeSeatId: 1, prioritySeatId: 2,
      attackers: [{ cardId: 'brute', defenderSeatId: 2 }], blockers: [] })
    expect((declareBlocker(game.seats, game.state, 2, 'bear', 'brute') as any).ok).toBe(false)
  })

  it('allows an additional land play this turn (Explore)', () => {
    const game = table()
    expect(game.cast('Explore').ok).toBe(true)
    expect(playBasicLand(game.seats, game.state, 1, game.hand('Forest', 'first').id).ok).toBe(true)
    expect(playBasicLand(game.seats, game.state, 1, game.hand('Forest', 'second').id).ok).toBe(true)
    expect(playBasicLand(game.seats, game.state, 1, game.hand('Forest', 'third').id).ok).toBe(false)
  })

  it('stops the target player from playing lands this turn (Turf Wound)', () => {
    const game = table()
    expect(game.cast('Turf Wound', { targetSeatId: 1 }).ok).toBe(true)
    const response: any = playBasicLand(game.seats, game.state, 1, game.hand('Forest', 'forest').id)
    expect(response.ok).toBe(false)
    expect(response.error).toMatch(/can't play lands/)
  })

  it('stops your opponents from casting spells this turn (Silence)', () => {
    const game = table()
    expect(game.cast('Silence').ok).toBe(true)
    Object.assign(game.state, { prioritySeatId: 2 })
    expect(game.cast('Shock', { targetSeatId: 1 }, 2).ok).toBe(false)
    Object.assign(game.state, { prioritySeatId: 1 })
    expect(game.cast('Shock', { targetSeatId: 2 }).ok).toBe(true)
  })
})
