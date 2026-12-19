import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { addPlayerEffect } from '../server/rules-state/player-effects.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SK1: "the next <spell> you cast this turn has cascade / storm / convoke",
// from a resolved ability, on real catalog cards: the next matching spell has
// it, the one after doesn't.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Crackling Spellslinger', 'Dark Apostle', 'Grizzly Bears', 'Divination', 'Lightning Bolt'])
})

const NONE = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const copy = (name: string, id: string) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Grizzly Bears', `deck-${id}-${index}`)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [], replacementEffects: [] }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const resolveAll = () => {
    for (let guard = 0; guard < 30 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
          choice.decision?.type === 'chooseObjects' ? { cardIds: [] } : { value: choice.decision?.options?.[0]?.value })
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = resolved.events ?? []
      if (events.length) queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  // Seat 1 casts the card from its hand; the cast result, the stack left as it is.
  const cast = (name: string, id: string, target: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) => {
    const card = copy(name, id)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), target, getBattlefieldTriggeredAbilities, choices)
    if (!result.ok) seats[0].handCards = seats[0].handCards.filter((item: any) => item.id !== id)
    return result
  }
  return { seats, state, put, resolveAll, cast }
}

describe('SK1: keywords for the next spell you cast this turn', () => {
  it('Dark Apostle: the next noncreature spell has cascade; a creature spell does not use it up', () => {
    const game = table()
    game.put('Dark Apostle', 'apostle')
    expect((activateLandAbility(game.seats, game.state, 1, 'apostle', 0) as any).ok).toBe(true)
    game.resolveAll()
    expect(game.cast('Grizzly Bears', 'bears').queuedTriggerCount ?? 0).toBe(0)
    game.resolveAll()
    expect(game.cast('Divination', 'div-1').queuedTriggerCount).toBeGreaterThanOrEqual(1)
    game.state.stack = []
    expect(game.cast('Divination', 'div-2').queuedTriggerCount ?? 0).toBe(0)
  })

  it('Crackling Spellslinger: cast, its next instant or sorcery has storm (copied for each spell cast before it)', () => {
    const game = table()
    expect(game.cast('Crackling Spellslinger', 'slinger').ok).toBe(true)
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('slinger')
    // The storm copy trigger: one spell (Spellslinger) was cast before it this turn.
    expect(game.cast('Lightning Bolt', 'bolt-1', { targetSeatId: 2 }).queuedTriggerCount).toBeGreaterThanOrEqual(1)
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(14)
    expect(game.cast('Lightning Bolt', 'bolt-2', { targetSeatId: 2 }).queuedTriggerCount ?? 0).toBe(0)
  })

  it('a convoke grant lets the next spell be convoked, then is used up', () => {
    const game = table()
    for (const id of ['b1', 'b2', 'b3', 'b4']) game.put('Grizzly Bears', id)
    addPlayerEffect(game.state, { kind: 'spellKeywords', seatId: 1, expires: 'endOfTurn', spells: {}, keywords: ['Convoke'], next: true })
    game.seats[0].manaCounters = { ...NONE }
    const first = game.cast('Grizzly Bears', 'new-1', {}, { convokeCardIds: ['b1', 'b2'] })
    expect(first.ok, first.error).toBe(true)
    game.resolveAll()
    expect(game.cast('Grizzly Bears', 'new-2', {}, { convokeCardIds: ['b3', 'b4'] }).ok).toBe(false)
  })
})
