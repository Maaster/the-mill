import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TR3: "Whenever you cast your first spell each turn" (the caster's first
// spell this turn) and "... during each (an) opponent's turn" (checked when it
// triggers).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Rodeo Pyromancers', 'Wavebreak Hippocamp', 'Brineborn Cutthroat',
    'Lightning Bolt', 'Forest'])
})

// Seat 1 controls `permanent` and casts Lightning Bolts at seat 2 on `active`'s turn.
function table(permanent: string, active: number) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 9, green: 0, colorless: 0 } }))
  seats[0].battlefieldCards.push(copy(permanent, 'source'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: active, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  let bolts = 0
  // Cast a Lightning Bolt; the number of triggers of `source` it put on the stack. Then resolve everything.
  const cast = () => {
    const bolt = copy('Lightning Bolt', `bolt-${bolts += 1}`)
    seats[0].handCards.push(bolt)
    state.prioritySeatId = 1
    const result: any = castSpell(seats, state, 1, bolt.id, getCardSpellDefinition(bolt), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, {})
    expect(result.ok, result.error).toBe(true)
    const triggered = state.stack.filter((item: any) => item.kind === 'triggeredAbility' && item.sourceCardId === 'source').length
    while (state.stack.length) expect((resolveTopOfStack(seats, state) as any).ok).toBe(true)
    return triggered
  }
  return { seats, state, cast }
}

describe('first-spell triggers', () => {
  it('triggers on your first spell each turn only (Rodeo Pyromancers)', () => {
    const game = table('Rodeo Pyromancers', 1)
    expect(game.cast()).toBe(1)
    // Lightning Bolt cost {R}; the trigger added {R}{R}.
    expect(game.seats[0].manaCounters.red).toBe(10)
    expect(game.cast()).toBe(0)
    expect(game.seats[0].manaCounters.red).toBe(9)
  })

  it("triggers on your first spell during an opponent's turn, not on your turn (Wavebreak Hippocamp)", () => {
    const yours = table('Wavebreak Hippocamp', 1)
    expect(yours.cast()).toBe(0)
    const theirs = table('Wavebreak Hippocamp', 2)
    expect(theirs.cast()).toBe(1)
    expect(theirs.seats[0].handCards).toHaveLength(1)
    expect(theirs.cast()).toBe(0)
  })

  it("triggers on each spell during an opponent's turn (Brineborn Cutthroat)", () => {
    const game = table('Brineborn Cutthroat', 2)
    expect(game.cast()).toBe(1)
    expect(game.cast()).toBe(1)
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'source').plusOneCounters).toBe(2)
    expect(table('Brineborn Cutthroat', 1).cast()).toBe(0)
  })
})
