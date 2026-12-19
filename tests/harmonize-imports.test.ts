import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ED3: Harmonize (702.180), imported: cast from the graveyard for the harmonize
// cost, optionally tapping an untapped creature you control to reduce the cost
// by {X}, X its power (generic mana only); the spell is exiled as it resolves.
// Unending Whisper: "Draw a card. Harmonize {5}{U}".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Unending Whisper', 'Hill Giant', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const whisper = copy('Unending Whisper', 'whisper')
  seats[0].graveyardCards.push(whisper)
  seats[0].mainDeck.push(copy('Grizzly Bears', 'top'))
  // Hill Giant (power 3) entered this turn: tapping it for Harmonize is a cost, not a {T} ability.
  const giant = { ...copy('Hill Giant', 'giant'), enteredTurnNumber: 2 }
  seats[0].battlefieldCards.push(giant)
  seats[1].battlefieldCards.push(copy('Hill Giant', 'their-giant', 2))
  const cast = (choices: Record<string, unknown>) => castSpell(seats, state, 1, whisper.id, getCardSpellDefinition(whisper), {},
    getBattlefieldTriggeredAbilities, { sourceZone: 'harmonize', ...choices })
  return { seats, state, giant, cast }
}

describe('Harmonize with its optional creature tap (ED3)', () => {
  it("reduces Unending Whisper's {5}{U} by the tapped creature's power, taps it, draws, and exiles the spell", () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
    const cast: any = game.cast({ harmonizeTapCardId: 'giant' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.giant.rotation).toBe(90)
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
    expect(resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities).ok).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['top'])
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toEqual(['whisper'])
  })

  it('costs the full {5}{U} without a tap', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 2 }
    expect((game.cast({}) as any).ok).toBe(false)
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 5 }
    expect((game.cast({}) as any).ok).toBe(true)
    expect(game.giant.rotation).toBe(0)
  })

  it("refuses a tapped creature or an opponent's creature", () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 5 }
    expect(game.cast({ harmonizeTapCardId: 'their-giant' })).toMatchObject({ ok: false, error: 'Tap an untapped creature you control for Harmonize.' })
    game.giant.rotation = 90
    expect(game.cast({ harmonizeTapCardId: 'giant' })).toMatchObject({ ok: false, error: 'Tap an untapped creature you control for Harmonize.' })
  })
})
