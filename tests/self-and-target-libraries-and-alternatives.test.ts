import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZN8: Giant Trap Door Spider (a creature without flying attacking you),
// Floodpits Drowner (shuffled into their owners' libraries), Not Forgotten
// (the top or bottom, as you choose) and Zuko's Conviction (kicked: onto the
// battlefield tapped instead of into your hand).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Giant Trap Door Spider', 'Floodpits Drowner', 'Not Forgotten', "Zuko's Conviction",
    'Grizzly Bears', 'Serra Angel', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}-a`, id), copy('Island', `deck-${id}-b`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const activate = (cardId: string, targetCardId: string) => activateLandAbility(seats, state, 1, cardId, 0, targetCardId) as any
  const cast = (name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, activate, cast, resolve, ids }
}

describe('self-and-target libraries and destination alternatives', () => {
  it('exiles Giant Trap Door Spider and a creature without flying attacking you, not a flyer', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Giant Trap Door Spider', 'spider'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Serra Angel', 'angel', 2),
      game.copy('Grizzly Bears', 'home-bears', 2))
    Object.assign(game.state, { activeSeatId: 2, prioritySeatId: 1, step: 'declareBlockers',
      attackers: [{ cardId: 'bears', defenderSeatId: 1 }, { cardId: 'angel', defenderSeatId: 1 }] })
    expect(game.activate('spider', 'angel').ok).toBe(false)
    expect(game.activate('spider', 'home-bears').ok).toBe(false)
    const activated = game.activate('spider', 'bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0].exileCards)).toEqual(['spider'])
    expect(game.ids(game.seats[1].exileCards)).toEqual(['bears'])
  })

  it('shuffles Floodpits Drowner and a creature with a stun counter into their owners\' libraries', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Floodpits Drowner', 'drowner'))
    game.seats[1].battlefieldCards.push({ ...game.copy('Grizzly Bears', 'stunned', 2), stunCounters: 1 }, game.copy('Grizzly Bears', 'plain', 2))
    expect(game.activate('drowner', 'plain').ok).toBe(false)
    const activated = game.activate('drowner', 'stunned')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].mainDeck.map((card: any) => card.id)).toContain('drowner')
    expect(game.seats[1].mainDeck.map((card: any) => card.id)).toContain('stunned')
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['plain'])
  })

  it('puts the target card on the bottom of its owner\'s library when you choose bottom (Not Forgotten)', () => {
    const game = table()
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'their-bears', 2))
    game.cast('Not Forgotten', 'not-forgotten', { targetCardId: 'their-bears' })
    game.resolve()
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption' })
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bottom' }).ok).toBe(true)
    expect(game.seats[1].mainDeck[0].id).toBe('their-bears')
    expect(game.seats[0].battlefieldCards.some((card: any) => /Spirit/.test(card.type_line ?? card.typeLine ?? ''))).toBe(true)
  })

  it('returns the creature card to your hand, or onto the battlefield tapped when kicked (Zuko\'s Conviction)', () => {
    const plain = table()
    plain.seats[0].graveyardCards.push(plain.copy('Grizzly Bears', 'bears'))
    plain.cast("Zuko's Conviction", 'conviction', { targetCardId: 'bears' })
    plain.resolve()
    expect(plain.ids(plain.seats[0].handCards)).toEqual(['bears'])

    const kicked = table()
    kicked.seats[0].graveyardCards.push(kicked.copy('Grizzly Bears', 'bears'))
    kicked.cast("Zuko's Conviction", 'conviction', { targetCardId: 'bears' }, { costs: { optional: ['kicker'] } })
    kicked.resolve()
    const bears = kicked.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(bears?.rotation).toBe(90)
    expect(kicked.seats[0].handCards).toHaveLength(0)
  })
})
