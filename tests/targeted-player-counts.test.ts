import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition, getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B5B: counts of what the target player controls (Jovial Evil, Villainous Wrath), checked by number.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Jovial Evil', 'Villainous Wrath', 'Serra Angel', 'Grizzly Bears', 'Silvercoat Lion', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 5, blue: 5, black: 5, red: 5, green: 5, colorless: 5 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatIndex: number, ...names: string[]) => names.forEach((name, index) =>
    seats[seatIndex].battlefieldCards.push(copy(name, `bf-${seatIndex}-${index}`, seatIndex + 1)))
  const cast = (name: string) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 }, getBattlefieldTriggeredAbilities) as any
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, put, cast }
}

describe('counts of what the target player controls', () => {
  it('Jovial Evil deals twice the number of white creatures the target opponent controls', () => {
    const game = table()
    game.put(0, 'Serra Angel', 'Serra Angel')
    game.put(1, 'Serra Angel', 'Silvercoat Lion', 'Grizzly Bears')
    game.cast('Jovial Evil')
    expect(game.seats[1].lifeTotal).toBe(16)
    expect(game.seats[0].lifeTotal).toBe(20)
  })

  it('Villainous Wrath makes the target opponent lose life equal to their creatures, then destroys all creatures', () => {
    const game = table()
    game.put(0, 'Serra Angel')
    game.put(1, 'Silvercoat Lion', 'Grizzly Bears', 'Serra Angel')
    game.cast('Villainous Wrath')
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[0].battlefieldCards.length + game.seats[1].battlefieldCards.length).toBe(0)
  })
})
