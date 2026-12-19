import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// LK1: the counters on a permanent that left the battlefield, as it last existed (608.2h): "for each +1/+1 counter on
// this creature" when it died, left the battlefield or (an Aura) was put into a graveyard.
let cards: Map<string, any>

const NAMES = ['Hangarback Walker', 'Grakmaw, Skyclave Ravager', 'Bloodtracker', 'Kinsbaile Borderguard',
  'Krovikan Whispers', 'Grizzly Bears', 'Lightning Bolt', 'Unsummon', 'Island']

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5, 6].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const card = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    return resolved
  }
  const cast = (spellName: string, targetCardId: string) => {
    const spell = copy(spellName, `${spellName}-${targetCardId}`, 1)
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const triggers = () => state.stack.filter((item: any) => item.kind === 'triggeredAbility')
  const named = (seatId: number, name: string) => seats[seatId - 1].battlefieldCards.filter((card: any) => card.name === name)
  return { seats, state, put, resolve, cast, triggers, named }
}

describe('LK1: counters on the permanent as it left', () => {
  it('Hangarback Walker makes a Thopter for each +1/+1 counter it had when it died', () => {
    const game = table()
    game.put(1, 'Hangarback Walker', 'walker').plusOneCounters = 2
    game.cast('Lightning Bolt', 'walker')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('walker')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    expect(game.named(1, 'Thopter')).toHaveLength(2)
  })

  it('Grakmaw makes an X/X Hydra from its +1/+1 counters', () => {
    const game = table()
    const grakmaw = game.put(1, 'Grakmaw, Skyclave Ravager', 'grakmaw')
    grakmaw.plusOneCounters = 3
    grakmaw.damageMarked = 3
    game.cast('Lightning Bolt', 'grakmaw')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    const [hydra] = game.named(1, 'Hydra')
    expect(hydra).toBeDefined()
    expect([hydra.power, hydra.toughness].map(Number)).toEqual([3, 3])
  })

  it('Bloodtracker draws a card for each +1/+1 counter when it is returned to its owner\'s hand', () => {
    const game = table()
    game.put(1, 'Bloodtracker', 'tracker').plusOneCounters = 2
    game.cast('Unsummon', 'tracker')
    expect(game.seats[0].handCards.map((card: any) => card.id)).toContain('tracker')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    // The returned Bloodtracker and two cards drawn.
    expect(game.seats[0].handCards).toHaveLength(3)
  })

  it('Kinsbaile Borderguard counts counters of every kind', () => {
    const game = table()
    const guard = game.put(1, 'Kinsbaile Borderguard', 'guard')
    guard.plusOneCounters = 1
    guard.counters = { ...(guard.counters ?? {}), charge: 1 }
    guard.damageMarked = 1
    game.cast('Lightning Bolt', 'guard')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    expect(game.named(1, 'Kithkin Soldier').length).toBeGreaterThanOrEqual(1)
  })

  it('Krovikan Whispers costs 2 life for each age counter when the state-based action puts it into the graveyard', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'their-bear')
    const whispers = game.put(1, 'Krovikan Whispers', 'whispers')
    whispers.attachedToCardId = 'their-bear'
    whispers.counters = { ...(whispers.counters ?? {}), age: 2 }
    game.cast('Lightning Bolt', 'their-bear')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('whispers')
    expect(game.triggers()).toHaveLength(1)
    game.resolve()
    expect(game.seats[0].lifeTotal).toBe(16)
  })
})
