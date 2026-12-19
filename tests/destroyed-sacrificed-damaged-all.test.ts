import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { sacrificePermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CR6: "for each permanent destroyed this way" after "destroy all ...",
// "sacrifice all ..., then create that many ...", and "If a creature dealt
// damage this way would die this turn, exile it instead" after damage to each
// creature.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Anger of the Gods', 'Bane of Progress', 'Hellion Eruption', 'Reign of Terror',
    'Sol Ring', 'Pacifism', 'Grizzly Bears', 'Llanowar Elves', 'Serra Angel', 'Hill Giant', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 4 }, (_, index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const cast = (name: string) => {
    const spell = copy(name, 'spell', 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {})
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const ids = (seatId: number, zone = 'battlefieldCards') => seats[seatId - 1][zone].map((card: any) => card.id)
  return { seats, state, put, cast, ids }
}

describe('damage to each creature, exiled instead of dying', () => {
  it('exiles the creatures it killed (Anger of the Gods)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Llanowar Elves', 'elves')
    game.put(2, 'Serra Angel', 'angel')
    game.cast('Anger of the Gods')
    expect(game.ids(1, 'exileCards')).toEqual(['bears'])
    expect(game.ids(2, 'exileCards')).toEqual(['elves'])
    expect(game.ids(2, 'graveyardCards')).toEqual([])
    // Serra Angel (4/4) survives with 3 damage; if it dies this turn, it is exiled too.
    expect(game.ids(2)).toEqual(['angel'])
    sacrificePermanentForRules(game.seats, game.state, 'angel')
    expect(game.ids(2, 'exileCards')).toEqual(['elves', 'angel'])
  })
})

describe('destroyed or sacrificed this way', () => {
  it('puts a +1/+1 counter for each permanent destroyed (Bane of Progress)', () => {
    const game = table()
    const bane = game.put(1, 'Bane of Progress', 'bane')
    game.put(1, 'Sol Ring', 'ring')
    game.put(2, 'Sol Ring', 'their-ring')
    game.put(2, 'Pacifism', 'pacifism')
    const event = { type: 'permanent-entered', cardId: 'bane', seatId: 1 }
    expect(queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))).toBe(1)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(bane.plusOneCounters).toBe(3)
  })

  it('creates a Hellion for each creature sacrificed (Hellion Eruption)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Llanowar Elves', 'elves')
    game.put(2, 'Hill Giant', 'giant')
    game.cast('Hellion Eruption')
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Hellion', 'Hellion'])
    expect(game.ids(2)).toEqual(['giant'])
  })

  it('loses 2 life for each creature of the chosen color destroyed (Reign of Terror)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Llanowar Elves', 'elves')
    game.put(2, 'Serra Angel', 'angel')
    game.cast('Reign of Terror')
    const option = game.state.pendingKeywordChoice.decision.options.find((entry: any) => /green/.test(entry.label)).value
    const response: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: option })
    expect(response.ok, response.error).toBe(true)
    expect(game.ids(1)).toEqual([])
    expect(game.ids(2)).toEqual(['angel'])
    expect(game.seats[0].lifeTotal).toBe(16)
  })
})
