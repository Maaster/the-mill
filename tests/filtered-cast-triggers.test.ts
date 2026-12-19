import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SC1: "Whenever <a player> casts <a spell matching a filter>": the spell's
// card as cast, by its caster.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Pyrostatic Pillar', 'Soot Imp', 'Kurgadon', 'Shock', 'Hill Giant',
    'Grizzly Bears', 'Vampire Nighthawk', 'Craw Wurm', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [copy('Forest', `hand-${id}`, id)], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // A player casts a spell; the cast triggers go on the stack above it, and everything resolves.
  const cast = (name: string, seatId: number, targets: Record<string, unknown> = {}) => {
    state.activeSeatId = seatId
    state.prioritySeatId = seatId
    const spell = copy(name, `spell-${name}-${seatId}`, seatId)
    seats[seatId - 1].handCards.push(spell)
    // As the server casts: the battlefield's triggers come from getBattlefieldTriggeredAbilities.
    const response: any = castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities as any)
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length > 0) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  }
  return { seats, state, cast, copy }
}

describe('filtered cast triggers', () => {
  it('deals 2 damage to any player who casts a spell with mana value 3 or less (Pyrostatic Pillar)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Pyrostatic Pillar', 'pillar'))
    game.cast('Grizzly Bears', 2)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 18])
    // Mana value 4: no trigger. Mana value 2: the caster is dealt 2.
    game.cast('Hill Giant', 1)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([20, 18])
    game.cast('Grizzly Bears', 1)
    expect(game.seats.map((seat) => seat.lifeTotal)).toEqual([18, 18])
  })

  it('a nonblack spell costs its caster 1 life; a black one doesn\'t (Soot Imp)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Soot Imp', 'imp'))
    game.cast('Grizzly Bears', 2)
    expect(game.seats[1].lifeTotal).toBe(19)
    game.cast('Vampire Nighthawk', 2)
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('counts only your creature spells with mana value 6 or greater (Kurgadon)', () => {
    const game = table()
    const kurgadon = game.copy('Kurgadon', 'kurgadon')
    game.seats[0].battlefieldCards.push(kurgadon)
    game.cast('Hill Giant', 1)
    expect(kurgadon.plusOneCounters ?? 0).toBe(0)
    game.cast('Craw Wurm', 2)
    expect(kurgadon.plusOneCounters ?? 0).toBe(0)
    game.cast('Craw Wurm', 1)
    expect(kurgadon.plusOneCounters).toBe(3)
  })
})
