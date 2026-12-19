import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CO6: "Whenever Anje and/or one or more other Vampires you control enter,
// create a Blood token. This ability triggers only once each turn." (Anje, Maid
// of Dishonor) and "Whenever one or more other Rabbits, Bats, Birds, and/or Mice
// you control enter, scry 1." (Valley Questcaller).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Anje, Maid of Dishonor', 'Valley Questcaller', 'Vampire Nighthawk', 'Grizzly Bears',
    'Aven Skirmisher', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  // Puts the permanents onto the battlefield together and returns the number
  // of abilities that triggered; resolves them (scry: keep the card on top).
  const enter = (entries: [string, string][], resolve = true) => {
    const events = entries.map(([name, id]) => {
      seats[0].battlefieldCards.push(copy(name, id))
      return { type: 'permanent-entered', cardId: id, seatId: 1 }
    })
    const queued = queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    // The scry waits for its library choice: only the triggers are counted.
    if (!resolve) state.stack = []
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      while (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision
        const answered: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId,
          decision.type === 'chooseObjects' ? { cardIds: [] } : { value: decision.options?.[0]?.value ?? 'top' })
        expect(answered.ok, answered.error).toBe(true)
      }
    }
    return queued
  }
  const blood = () => seats[0].battlefieldCards.filter((card: any) => card.name === 'Blood').length
  return { seats, state, enter, blood }
}

describe('one or more permanents of the listed kinds entering (CO6)', () => {
  it('triggers for Anje herself, entering with another Vampire, once each turn (Anje, Maid of Dishonor)', () => {
    const game = table()
    expect(game.enter([['Anje, Maid of Dishonor', 'anje'], ['Vampire Nighthawk', 'hawk-1']])).toBe(1)
    expect(game.blood()).toBe(1)
    // Only once each turn.
    expect(game.enter([['Vampire Nighthawk', 'hawk-2']])).toBe(0)
    expect(game.blood()).toBe(1)
    // A non-Vampire doesn't trigger it, on a later turn either.
    game.state.turnNumber = 3
    expect(game.enter([['Grizzly Bears', 'bears']])).toBe(0)
    expect(game.enter([['Vampire Nighthawk', 'hawk-3']])).toBe(1)
    expect(game.blood()).toBe(2)
  })

  it('scries once for listed kinds entering together, not for itself (Valley Questcaller)', () => {
    const game = table()
    expect(game.enter([['Valley Questcaller', 'questcaller']], false)).toBe(0)
    expect(game.enter([['Grizzly Bears', 'bears']], false)).toBe(0)
    // Two Birds entering together: one scry.
    expect(game.enter([['Aven Skirmisher', 'aven-1'], ['Aven Skirmisher', 'aven-2']], false)).toBe(1)
    expect(game.enter([['Aven Skirmisher', 'aven-3']], false)).toBe(1)
  })
})
