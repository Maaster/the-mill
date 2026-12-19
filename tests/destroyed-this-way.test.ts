import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RD1: "Destroy all creatures. <Something> for each creature destroyed this
// way": the destroyed permanents as they last existed (608.2h), tokens included.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Fumigate', 'Ceaseless Conflict', 'Blood Money', 'Grizzly Bears', 'Darksteel Myr'])
})

// Seat 1 controls `mine`, seat 2 `theirs` (an entry with `token: true` is a token copy); seat 1 casts `spell`.
function wipe(spell: string, mine: any[], theirs: any[]) {
  const copy = ([name, id, token]: any, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...(token ? { isToken: true } : {}) })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  seats[0].battlefieldCards.push(...mine.map((entry) => copy(entry, 1)))
  seats[1].battlefieldCards.push(...theirs.map((entry) => copy(entry, 2)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const card = copy([spell, 'spell'], 1)
  seats[0].handCards.push(card)
  const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), {}, getBattlefieldTriggeredAbilities, {})
  expect(cast.ok, cast.error).toBe(true)
  expect(resolveTopOfStack(seats, state).ok).toBe(true)
  return { seats, tokens: (seatIndex: number) => seats[seatIndex].battlefieldCards.filter((entry: any) => entry.isToken).map((entry: any) => entry.name) }
}

describe('counting what was destroyed this way', () => {
  it('counts every creature destroyed, a token too, and not an indestructible one (Fumigate)', () => {
    const { seats } = wipe('Fumigate', [['Grizzly Bears', 'bears'], ['Grizzly Bears', 'token', true]], [['Grizzly Bears', 'theirs'],
      ['Darksteel Myr', 'myr']])
    expect(seats[0].lifeTotal).toBe(23)
  })

  it('counts only nontoken creatures you controlled (Ceaseless Conflict)', () => {
    const { tokens } = wipe('Ceaseless Conflict', [['Grizzly Bears', 'bears'], ['Grizzly Bears', 'token', true]], [['Grizzly Bears', 'theirs']])
    expect(tokens(0)).toEqual(['Spirit'])
  })

  it('counts nontoken creatures on both sides (Blood Money)', () => {
    const { tokens } = wipe('Blood Money', [['Grizzly Bears', 'bears'], ['Grizzly Bears', 'token', true]], [['Grizzly Bears', 'theirs']])
    expect(tokens(0)).toEqual(['Treasure', 'Treasure'])
  })
})
