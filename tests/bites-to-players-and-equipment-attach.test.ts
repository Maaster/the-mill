import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG8: "Target creature you control deals damage equal to its power to target
// player / any target" (Gravitic Punch, Soul's Fire), and attaching a target
// Equipment you control to this creature (Kazuul's Toll Collector) or to up to
// one target creature you control (Iron Hills Stalwart's enter trigger).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Soul's Fire", 'Gravitic Punch', "Kazuul's Toll Collector", 'Iron Hills Stalwart',
    'Bonesplitter', 'Hill Giant', 'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [1, 2].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string, seatId: number) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: Record<string, unknown>) => {
    const card = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolveTop = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const graveyard = (seatId: number) => seats[seatId - 1].graveyardCards.map((card: any) => card.id)
  return { seats, state, permanent, cast, resolveTop, graveyard }
}

describe('a bite to a player or any target (TG8)', () => {
  it('deals damage equal to its power to target player (Gravitic Punch)', () => {
    const game = table()
    game.permanent('Hill Giant', 'giant', 1)
    const cast = game.cast('Gravitic Punch', { targetCardId: 'giant', secondTargetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolveTop()
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('deals the damage to a player or to a creature (Soul\'s Fire)', () => {
    const atPlayer = table()
    atPlayer.permanent('Hill Giant', 'giant', 1)
    expect(atPlayer.cast("Soul's Fire", { targetCardId: 'giant', secondTargetSeatId: 2 }).ok).toBe(true)
    atPlayer.resolveTop()
    expect(atPlayer.seats[1].lifeTotal).toBe(17)

    const atCreature = table()
    const giant = atCreature.permanent('Hill Giant', 'giant', 1)
    atCreature.permanent('Grizzly Bears', 'bears', 2)
    expect(atCreature.cast("Soul's Fire", { targetCardId: 'giant', secondTargetCardId: 'bears' }).ok).toBe(true)
    atCreature.resolveTop()
    expect(atCreature.graveyard(2)).toContain('bears')
    expect(giant.damageMarked ?? 0).toBe(0)
    expect(atCreature.seats[1].lifeTotal).toBe(20)
  })

  it('refuses an opponent\'s creature as the source, and deals nothing once the source is gone', () => {
    const game = table()
    game.permanent('Hill Giant', 'their-giant', 2)
    expect(game.cast("Soul's Fire", { targetCardId: 'their-giant', secondTargetSeatId: 2 }).ok).toBe(false)
    game.permanent('Hill Giant', 'giant', 1)
    expect(game.cast("Soul's Fire", { targetCardId: 'giant', secondTargetSeatId: 2 }).ok).toBe(true)
    game.seats[0].graveyardCards.push(...game.seats[0].battlefieldCards.splice(0, 1))
    game.resolveTop()
    expect(game.seats[1].lifeTotal).toBe(20)
  })
})

describe('attaching a target Equipment you control (TG8)', () => {
  it("attaches it to this creature (Kazuul's Toll Collector)", () => {
    const game = table()
    game.permanent("Kazuul's Toll Collector", 'kazuul', 1)
    const bonesplitter = game.permanent('Bonesplitter', 'bonesplitter', 1)
    const response: any = activateLandAbility(game.seats, game.state, 1, 'kazuul', 0, 'bonesplitter')
    expect(response.ok, response.error).toBe(true)
    game.resolveTop()
    expect(bonesplitter.attachedToCardId).toBe('kazuul')
  })

  it("refuses an opponent's Equipment (Kazuul's Toll Collector)", () => {
    const game = table()
    game.permanent("Kazuul's Toll Collector", 'kazuul', 1)
    game.permanent('Bonesplitter', 'their-bonesplitter', 2)
    expect((activateLandAbility(game.seats, game.state, 1, 'kazuul', 0, 'their-bonesplitter') as any).ok).toBe(false)
  })

  it('attaches it to the chosen creature as Iron Hills Stalwart enters, or to nothing', () => {
    for (const chooseCreature of [true, false]) {
      const game = table()
      const bonesplitter = game.permanent('Bonesplitter', 'bonesplitter', 1)
      game.permanent('Grizzly Bears', 'bears', 1)
      const stalwart = game.permanent('Iron Hills Stalwart', 'stalwart', 1)
      const event = { type: 'permanent-entered', cardId: stalwart.id, seatId: 1 }
      queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
      const first = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)
      expect(first).toEqual(['bonesplitter'])
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bonesplitter' }).ok).toBe(true)
      const second = game.state.pendingKeywordChoice.decision.options.map((option: any) => option.value)
      expect(second).toEqual(expect.arrayContaining(['bears', 'stalwart']))
      const decline = game.state.pendingKeywordChoice.decision.options.find((option: any) => option.value !== 'bears'
        && option.value !== 'stalwart')?.value
      expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: chooseCreature ? 'bears' : decline }).ok).toBe(true)
      game.resolveTop()
      expect(bonesplitter.attachedToCardId).toBe(chooseCreature ? 'bears' : undefined)
    }
  })
})
