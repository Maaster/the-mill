import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC1: filters with two qualifiers on one key, toughness comparisons, blocking
// creatures and historic permanents, on imported cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Filter Out', 'Victim of Night', 'Citywide Bust', 'Desynchronization', 'Death Tyrant',
    'Murder', 'Grizzly Bears', 'Gravedigger', 'Sol Ring', 'Pacifism', 'Island', 'Colossal Dreadmaw', 'Isamaru, Hound of Konda',
    'Wall of Stone'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, cast, resolve, ids }
}

describe('combined filter qualifiers', () => {
  it('returns only noncreature, nonland permanents (Filter Out)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sol Ring', 'ring'), game.copy('Grizzly Bears', 'bears'), game.copy('Island', 'island'))
    game.seats[1].battlefieldCards.push(game.copy('Pacifism', 'pacifism', 2))
    expect(game.cast(1, 'Filter Out', 'filter').ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0].handCards)).toEqual(['ring'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['pacifism'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears', 'island'])
  })

  it('refuses a creature of any excluded type (Victim of Night)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Gravedigger', 'zombie', 2), game.copy('Grizzly Bears', 'bears', 2))
    expect(game.cast(1, 'Victim of Night', 'victim', { targetCardId: 'zombie' }).ok).toBe(false)
    expect(game.cast(1, 'Victim of Night', 'victim-2', { targetCardId: 'bears' }).ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears'])
  })

  it('destroys only creatures with toughness 4 or greater (Citywide Bust)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Colossal Dreadmaw', 'dreadmaw', 2), game.copy('Wall of Stone', 'wall', 2),
      game.copy('Grizzly Bears', 'bears', 2))
    expect(game.cast(1, 'Citywide Bust', 'bust').ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['dreadmaw', 'wall'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears'])
  })

  it('returns each nonland permanent that is not historic (Desynchronization)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sol Ring', 'ring'), game.copy('Isamaru, Hound of Konda', 'isamaru'),
      game.copy('Grizzly Bears', 'bears'), game.copy('Island', 'island'))
    expect(game.cast(1, 'Desynchronization', 'desync').ok).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['isamaru', 'island', 'ring'])
  })

  it('makes a Zombie when a blocking creature an opponent controls dies, not an unblocking one (Death Tyrant)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Death Tyrant', 'tyrant'), game.copy('Grizzly Bears', 'attacker'))
    game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'blocker', 2), game.copy('Grizzly Bears', 'idle', 2))
    game.state.step = 'declareBlockers'
    game.state.attackers = [{ cardId: 'attacker', attackerSeatId: 1, defenderSeatId: 2 }]
    game.state.blockers = [{ cardId: 'blocker', attackerId: 'attacker' }]
    const zombies = () => game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Zombie')
    expect(game.cast(1, 'Murder', 'murder-1', { targetCardId: 'idle' }).ok).toBe(true)
    game.resolve()
    expect(game.state.stack).toHaveLength(0)
    expect(game.cast(1, 'Murder', 'murder-2', { targetCardId: 'blocker' }).ok).toBe(true)
    game.resolve()
    expect(game.state.stack).toHaveLength(1)
    game.resolve()
    expect(zombies()).toHaveLength(1)
  })
})
