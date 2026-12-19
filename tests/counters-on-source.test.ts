import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PN1: a triggered ability's PutCounter step without an object of its own
// puts the counters on the permanent whose ability it is.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Champion of the Parish', 'Quandrix Pledgemage', 'Reverent Hunter', 'Elite Vanguard',
    'Grizzly Bears', 'Shock'])
})

function table(permanents: string[]) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  for (const name of permanents) seats[0].battlefieldCards.push(copy(name, name))
  const cast = (name: string, targets: object = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  const permanent = (id: string) => seats[0].battlefieldCards.find((entry: any) => entry.id === id)
  return { seats, cast, permanent }
}

describe('counters on the source by default', () => {
  it('puts a +1/+1 counter on Champion of the Parish when another Human enters, not for a non-Human', () => {
    const game = table(['Champion of the Parish'])
    game.cast('Elite Vanguard')
    expect(game.permanent('Champion of the Parish').plusOneCounters).toBe(1)
    expect(game.permanent('spell-Elite Vanguard').plusOneCounters ?? 0).toBe(0)
    game.cast('Grizzly Bears')
    expect(game.permanent('Champion of the Parish').plusOneCounters).toBe(1)
  })

  it('puts a +1/+1 counter on Quandrix Pledgemage when you cast an instant', () => {
    const game = table(['Quandrix Pledgemage'])
    game.cast('Shock', { targetSeatId: 2 })
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.permanent('Quandrix Pledgemage').plusOneCounters).toBe(1)
  })

  it('puts counters equal to your devotion to green on Reverent Hunter as it enters', () => {
    // Reverent Hunter ({2}{G}) counts itself, and Quandrix Pledgemage ({1}{G/U}{G/U}) adds two (700.5a): devotion 3.
    const game = table(['Quandrix Pledgemage'])
    game.cast('Reverent Hunter')
    expect(game.permanent('spell-Reverent Hunter').plusOneCounters).toBe(3)
  })
})
