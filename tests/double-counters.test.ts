import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG2: "double the number of +1/+1 counters on ..." (701.10e), via native definitions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Growth Curve', 'Biogenic Upgrade', 'Dragonsguard Elite', 'Bristly Bill, Spine Sower',
    'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1, plusOneCounters = 0) => ({ ...structuredClone(cards.get(name)), id,
    ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...(plusOneCounters ? { plusOneCounters } : {}) })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: any) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  const counters = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)?.plusOneCounters ?? 0
  return { seats, state, copy, cast, counters }
}

describe('doubling +1/+1 counters', () => {
  it('puts a counter on the target, then doubles its counters (Growth Curve)', () => {
    const { seats, copy, cast, counters } = table()
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears', 1, 2))
    cast('Growth Curve', { targetCardId: 'bears' })
    expect(counters('bears')).toBe(6)
  })

  it('distributes three counters, then doubles each target\'s counters (Biogenic Upgrade)', () => {
    const { seats, copy, cast, counters } = table()
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'bears', 1, 1), copy('Hill Giant', 'giant'))
    cast('Biogenic Upgrade', { targetCardIds: ['bears', 'giant'], divisions: [2, 1] })
    expect(counters('bears')).toBe(6)
    expect(counters('giant')).toBe(2)
  })

  it('doubles its own counters (Dragonsguard Elite), and those on each creature you control (Bristly Bill)', () => {
    const { seats, state, copy, counters } = table()
    seats[0].battlefieldCards.push(copy('Dragonsguard Elite', 'elite', 1, 3), copy('Bristly Bill, Spine Sower', 'bill', 1, 1),
      copy('Grizzly Bears', 'bears', 1))
    seats[1].battlefieldCards.push(copy('Hill Giant', 'theirs', 2, 2))
    const doubled: any = activateLandAbility(seats, state, 1, 'elite', 0)
    expect(doubled.ok, doubled.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect(counters('elite')).toBe(6)
    const all: any = activateLandAbility(seats, state, 1, 'bill', 0)
    expect(all.ok, all.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    expect([counters('elite'), counters('bill'), counters('bears'), counters('theirs')]).toEqual([12, 2, 0, 2])
  })
})
