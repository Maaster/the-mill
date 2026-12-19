import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { getCounterAmount } from '../server/rules-state/rules-counters.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LT5: library searches whose count is a quantity ("up to X basic land cards,
// where X is Rampant Rejuvenator's power"), searches that put cards into your
// graveyard (Entomb, Oriq Loremage), and "remove a +1/+1 counter from it. If
// you do, ..." (Noosegraf Mob).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rampant Rejuvenator', 'Entomb', 'Oriq Loremage', 'Noosegraf Mob', 'Forest', 'Island',
    'Plains', 'Lightning Bolt', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length && !seats[0].pendingLandcycling && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const find = (cardId: string | null) => {
    const result: any = resolveLandcycling(seats[0], cardId, Math.random, false, state, seats)
    expect(result.ok, result.error).toBe(true)
    return result
  }
  const ids = (zone: string) => seats[0][zone].map((card: any) => card.id)
  return { seats, state, copy, resolve, trigger, find, ids }
}

describe('counted searches, searches to the graveyard, and removing a counter "if you do"', () => {
  it('searches for up to as many basic lands as Rampant Rejuvenator\'s power as it last existed', () => {
    const game = table()
    const hydra = game.copy('Rampant Rejuvenator', 'hydra')
    hydra.plusOneCounters = 2
    game.seats[0].battlefieldCards.push(hydra)
    game.seats[0].mainDeck.push(game.copy('Forest', 'forest'), game.copy('Island', 'island'), game.copy('Plains', 'plains'))
    hydra.damageMarked = 99
    const { events } = performStateBasedActions(game.seats, game.state) as any
    game.trigger(events)
    game.resolve()
    expect(game.seats[0].pendingLandcycling).toMatchObject({ destination: 'battlefield', searchRemaining: 2 })
    game.find('forest')
    game.find('island')
    expect(game.seats[0].pendingLandcycling).toBeNull()
    expect(game.ids('battlefieldCards')).toEqual(['forest', 'island'])
    expect(game.ids('mainDeck')).toEqual(['plains'])
  })

  it('puts the card found into your graveyard (Entomb)', () => {
    const game = table()
    game.seats[0].mainDeck.push(game.copy('Grizzly Bears', 'bears'), game.copy('Forest', 'forest'))
    const spell = game.copy('Entomb', 'entomb')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[0].pendingLandcycling).toMatchObject({ destination: 'graveyard' })
    game.find('bears')
    expect(game.ids('graveyardCards')).toContain('bears')
    expect(game.ids('handCards')).toEqual([])
    expect(game.ids('mainDeck')).toEqual(['forest'])
  })

  it('puts a +1/+1 counter on Oriq Loremage only if the card it put into your graveyard is an instant or sorcery', () => {
    for (const [name, expected] of [['Lightning Bolt', 1], ['Grizzly Bears', 0]] as const) {
      const game = table()
      game.seats[0].battlefieldCards.push(game.copy('Oriq Loremage', 'oriq'))
      game.seats[0].mainDeck.push(game.copy(name, 'found'), game.copy('Forest', 'forest'))
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'oriq', 0)
      expect(activated.ok, activated.error).toBe(true)
      game.resolve()
      game.find('found')
      game.resolve()
      expect(game.ids('graveyardCards')).toEqual(['found'])
      expect(getCounterAmount(game.seats[0].battlefieldCards.find((card: any) => card.id === 'oriq'), '+1/+1')).toBe(expected)
    }
  })

  it('creates a Zombie only when Noosegraf Mob had a +1/+1 counter to remove', () => {
    const game = table()
    const mob = game.copy('Noosegraf Mob', 'mob')
    mob.plusOneCounters = 1
    game.seats[0].battlefieldCards.push(mob)
    const cast = [{ type: 'spell-cast', seatId: 2, cardId: 'bolt', cardName: 'Lightning Bolt', typeLine: 'Instant' }]
    game.trigger(cast)
    game.resolve()
    expect(getCounterAmount(mob, '+1/+1')).toBe(0)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')).toHaveLength(1)
    game.trigger(cast)
    game.resolve()
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')).toHaveLength(1)
  })
})
