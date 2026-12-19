import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC7: counters of any kind a single PutCounter takes on each permanent of a
// filter (-1/-1, keyword and plain counters; "with lifelink"), and moving a
// fixed number of +1/+1 counters between the source and a target (the
// engine's moveCounters with `amount`), or all of them from every creature.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Darkness Descends', 'Carnifex Demon', 'Duskfang Mentor', 'Vraska Joins Up',
    'Simic Fluxmage', 'Cytoplast Root-Kin', 'Spike Cannibal', 'Grizzly Bears', 'Craw Wurm', 'Ajani\'s Pridemate', 'Island'])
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
  const put = (seatIndex: number, name: string, id: string) => {
    const card = copy(name, id, seatIndex + 1)
    seats[seatIndex].battlefieldCards.push(card)
    return card
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const activate = (cardId: string, targetCardId?: string) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, 0, targetCardId)
    expect(activated.ok, activated.error).toBe(true)
    resolveAll()
  }
  // `id` enters under seat 1's control; its enters triggers resolve.
  const enter = (name: string, id: string) => {
    const card = put(0, name, id)
    const events = [{ type: 'permanent-entered', cardId: id, seatId: 1 }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolveAll()
    return card
  }
  const card = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  return { seats, state, copy, put, activate, enter, resolveAll, card }
}

describe('counters on each permanent', () => {
  it('puts two -1/-1 counters on each creature (Darkness Descends)', () => {
    const game = table()
    game.put(0, 'Grizzly Bears', 'bears')
    game.put(1, 'Craw Wurm', 'wurm')
    const spell = game.copy('Darkness Descends', 'spell')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].graveyardCards.map((entry: any) => entry.id)).toContain('bears')
    expect(game.card('wurm').minusOneCounters).toBe(2)
  })

  it('removes a -1/-1 counter from itself to put one on each other creature (Carnifex Demon)', () => {
    const game = table()
    const demon = game.put(0, 'Carnifex Demon', 'demon')
    demon.minusOneCounters = 2
    game.put(1, 'Craw Wurm', 'wurm')
    game.activate('demon')
    expect(demon.minusOneCounters).toBe(1)
    expect(game.card('wurm').minusOneCounters).toBe(1)
  })

  it('puts a +1/+1 counter only on your creatures with lifelink (Duskfang Mentor)', () => {
    const game = table()
    game.put(0, 'Duskfang Mentor', 'mentor')
    const pridemate = game.put(0, "Ajani's Pridemate", 'pridemate')
    pridemate.counters = { lifelink: 1 }
    game.put(0, 'Grizzly Bears', 'bears')
    game.activate('mentor')
    expect(pridemate.plusOneCounters).toBe(1)
    expect(game.card('bears').plusOneCounters ?? 0).toBe(0)
  })

  it('puts a deathtouch counter on each creature you control (Vraska Joins Up)', () => {
    const game = table()
    game.put(0, 'Grizzly Bears', 'bears')
    game.put(1, 'Craw Wurm', 'wurm')
    game.enter('Vraska Joins Up', 'vraska')
    expect(game.card('bears').deathtouchCounters).toBe(1)
    expect(game.card('wurm').deathtouchCounters ?? 0).toBe(0)
  })
})

describe('moving counters', () => {
  it('moves one +1/+1 counter from itself onto target creature (Simic Fluxmage)', () => {
    const game = table()
    const fluxmage = game.put(0, 'Simic Fluxmage', 'fluxmage')
    fluxmage.plusOneCounters = 2
    game.put(1, 'Grizzly Bears', 'bears')
    game.activate('fluxmage', 'bears')
    expect(fluxmage.plusOneCounters).toBe(1)
    expect(game.card('bears').plusOneCounters).toBe(1)
  })

  it('moves one +1/+1 counter from target creature you control onto itself (Cytoplast Root-Kin)', () => {
    const game = table()
    const rootKin = game.put(0, 'Cytoplast Root-Kin', 'root-kin')
    const bears = game.put(0, 'Grizzly Bears', 'bears')
    bears.plusOneCounters = 3
    game.activate('root-kin', 'bears')
    expect(bears.plusOneCounters).toBe(2)
    expect(rootKin.plusOneCounters).toBe(1)
  })

  it('moves all +1/+1 counters from all creatures onto it (Spike Cannibal)', () => {
    const game = table()
    game.put(0, 'Grizzly Bears', 'bears').plusOneCounters = 2
    game.put(1, 'Craw Wurm', 'wurm').plusOneCounters = 1
    expect(game.copy('Spike Cannibal', 'probe').plusOneCounters ?? 0).toBe(0)
    const cannibal = game.enter('Spike Cannibal', 'cannibal')
    expect(game.state.stack).toHaveLength(0)
    // Its own counter ("enters with a +1/+1 counter on it") and the three moved.
    expect(cannibal.plusOneCounters).toBe(4)
    expect(game.card('bears').plusOneCounters ?? 0).toBe(0)
    expect(game.card('wurm').plusOneCounters ?? 0).toBe(0)
  })
})
