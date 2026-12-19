import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TQ6: "Creatures target player controls get -2/-2 until end of turn" (a
// group modification targeting a player's creatures), and the paired fight wording with colors
// ("target green creature") or a redundant "another".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Arms of Hadar', 'Neutralize the Guards', 'Hunt the Hunter', 'Swift Kick',
    'Grizzly Bears', 'Llanowar Elves', 'Hill Giant', 'Island'])
})

// You (seat 1) control a Grizzly Bears (green) and a Hill Giant (red); the
// opponent (seat 2) a Grizzly Bears and a Hill Giant.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Hill Giant', `giant-${id}`, id)],
    graveyardCards: [], exileCards: [], mainDeck: [1, 2, 3].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targets: Record<string, unknown>) => {
    const card = copy(name, `${name}-card`, 1)
    seats[0].handCards.push(card)
    return castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, {}) as any
  }
  const resolve = () => { while (state.stack.length && !state.pendingKeywordChoice) expect(resolveTopOfStack(seats, state).ok).toBe(true) }
  // The permanents put there (the resolved spell card left out).
  const graveyard = (seat: number) => seats[seat - 1].graveyardCards.map((card: any) => card.id)
    .filter((id: string) => !id.endsWith('-card')).sort()
  return { seats, state, cast, resolve, graveyard }
}

describe('creatures target player controls (TQ6)', () => {
  it('gives -2/-2 to the target player\'s creatures only (Arms of Hadar)', () => {
    const game = table()
    const cast = game.cast('Arms of Hadar', { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // The 2/2 dies; the 3/3 survives as a 1/1; yours are untouched.
    expect(game.graveyard(2)).toEqual(['bears-2'])
    expect(game.graveyard(1)).toEqual([])
  })

  it('takes an opponent only (Neutralize the Guards)', () => {
    const game = table()
    expect(game.cast('Neutralize the Guards', { targetSeatId: 1 }).ok).toBe(false)
    expect(game.cast('Neutralize the Guards', { targetSeatId: 2 }).ok).toBe(true)
  })
})

describe('paired fight wording (TQ6)', () => {
  it('fights only between green creatures (Hunt the Hunter)', () => {
    const game = table()
    expect(game.cast('Hunt the Hunter', { targetCardId: 'giant-1', secondTargetCardId: 'bears-2' }).ok).toBe(false)
    expect(game.cast('Hunt the Hunter', { targetCardId: 'bears-1', secondTargetCardId: 'giant-2' }).ok).toBe(false)
    const cast = game.cast('Hunt the Hunter', { targetCardId: 'bears-1', secondTargetCardId: 'bears-2' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // A 4/4 fights a 2/2.
    expect(game.graveyard(2)).toEqual(['bears-2'])
    expect(game.graveyard(1)).toEqual([])
  })

  it('pumps, then fights a creature you don\'t control (Swift Kick)', () => {
    const game = table()
    const cast = game.cast('Swift Kick', { targetCardId: 'giant-1', secondTargetCardId: 'giant-2' })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // A 4/3 fights a 3/3: the opponent's Giant dies, yours too.
    expect(game.graveyard(2)).toEqual(['giant-2'])
    expect(game.graveyard(1)).toEqual(['giant-1'])
  })
})
