import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardMap } from './support/game-fixtures'

// DX1: "that creature deals damage equal to its power to <this>" after this
// creature's damage (Karplusan Yeti, Cyclops Gladiator), damage targets read as
// a filter (Rending Volley: "target white or blue creature"), and "target
// creature defending player controls" on an attack trigger (Hellkite Whelp).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Karplusan Yeti', 'Cyclops Gladiator', 'Rending Volley', 'Hellkite Whelp',
    'Grizzly Bears', 'Savannah Lions', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `${name}-card`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const trigger = (event: any) => queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const offered = () => (triggerTargetView(state)?.candidateCards ?? []).map((card: any) => card.id).sort()
  const answer = (value: string) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(response.ok, response.error).toBe(true)
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (cardsInZone: any[]) => cardsInZone.map((card: any) => card.id).sort()
  return { seats, state, put, cast, trigger, offered, answer, resolve, ids }
}

describe('damage dealt back by the target creature (DX1)', () => {
  it('deals damage equal to its power to target creature, which deals damage equal to its power back (Karplusan Yeti)', () => {
    const game = table()
    const yeti = game.put(1, 'Karplusan Yeti', 'yeti')
    game.put(2, 'Grizzly Bears', 'bears')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'yeti', 0, 'bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears'])
    // The Bears (2/2) dealt 2 damage to the Yeti (3/3), which survives.
    expect(yeti.damageMarked).toBe(2)
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['yeti'])
  })

  it('both deal damage only if you choose to, on the defending player\'s creature (Cyclops Gladiator)', () => {
    const game = table()
    const gladiator = game.put(1, 'Cyclops Gladiator', 'gladiator')
    game.put(2, 'Hill Giant', 'p2-giant')
    game.put(3, 'Grizzly Bears', 'p3-bears')
    game.state.step = 'declareAttackers'
    game.trigger({ type: 'creature-attacks', cardId: 'gladiator', seatId: 1, defenderSeatId: 2 })
    expect(game.offered()).toEqual(['p2-giant'])
    game.answer('p2-giant')
    game.resolve()
    if (game.state.pendingKeywordChoice) game.answer('yes')
    // The Gladiator (4/4) deals 4 damage to the Hill Giant (3/3), which deals 3 back.
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['p2-giant'])
    expect(gladiator.damageMarked).toBe(3)
  })
})

describe('damage targets read as a filter (DX1)', () => {
  it('can target only a white or blue creature (Rending Volley)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Savannah Lions', 'lions')
    expect(game.cast('Rending Volley', { targetCardId: 'bears' }).ok).toBe(false)
    const cast = game.cast('Rending Volley', { targetCardId: 'lions' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['lions'])
  })

  it('targets a creature the defending player controls when it attacks (Hellkite Whelp)', () => {
    const game = table()
    game.put(1, 'Hellkite Whelp', 'whelp')
    game.put(1, 'Savannah Lions', 'my-lions')
    game.put(2, 'Savannah Lions', 'p2-lions')
    game.put(3, 'Grizzly Bears', 'p3-bears')
    game.state.step = 'declareAttackers'
    game.trigger({ type: 'creature-attacks', cardId: 'whelp', seatId: 1, defenderSeatId: 3 })
    expect(game.offered()).toEqual(['p3-bears'])
    game.answer('p3-bears')
    game.resolve()
    expect(game.seats[2].battlefieldCards.find((card: any) => card.id === 'p3-bears').damageMarked).toBe(1)
  })
})
