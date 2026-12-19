import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { activateKeywordAbility, castSpell, createRulesRuntimeState, resolveTopOfStack } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KW6: imported Suspend (702.62a) on creatures and sorceries, and Foretell
// (702.143a) on permanent cards, through the engine's hand actions.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Gargadon', 'Rift Bolt', 'Augury Raven', 'Grizzly Bears'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => ({ id: `library-${id}-${index}`, name: 'Library Card', ownerSeatId: id })),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  let state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const inHand = (name: string) => {
    const card = { ...structuredClone(cards.get(name)), id: name, ownerSeatId: 1 }
    seats[0].handCards.push(card)
    return card
  }
  // Seat 1's next turn: untap, then upkeep (its suspend trigger resolves).
  const nextUpkeep = () => {
    state = { ...state, turnNumber: state.turnNumber + 1, activeSeatId: 1, prioritySeatId: 1, step: 'untap', stack: [] }
    const result: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    state = result.turnState
    while (state.stack.length && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.error).toBeUndefined()
    }
  }
  return { seats, get state() { return state }, set state(value) { state = value }, inHand, nextUpkeep }
}

describe('imported Suspend and Foretell (KW6)', () => {
  it('Gargadon is suspended for {1}{R}, loses a counter each upkeep, then is cast free with haste', () => {
    const game = table()
    const gargadon = game.inHand('Gargadon')
    game.seats[0].manaCounters.red = 1
    expect(activateKeywordAbility(game.seats, game.state, 1, gargadon.id, 'suspend').ok).toBe(false)
    game.seats[0].manaCounters.colorless = 1
    // Not while a spell or ability is on the stack (sorcery timing).
    game.state.stack = [{ id: 'other', kind: 'triggeredAbility', controllerSeatId: 2, instructions: [] }]
    expect(activateKeywordAbility(game.seats, game.state, 1, gargadon.id, 'suspend').ok).toBe(false)
    game.state.stack = []
    expect(activateKeywordAbility(game.seats, game.state, 1, gargadon.id, 'suspend').ok).toBe(true)
    expect(game.seats[0].exileCards[0]).toMatchObject({ id: 'Gargadon', suspendInExile: true, timeCounters: 4 })
    for (const left of [3, 2, 1]) {
      game.nextUpkeep()
      expect(game.seats[0].exileCards[0].timeCounters).toBe(left)
    }
    game.nextUpkeep()
    expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ id: 'Gargadon', zone: 'exile', free: true })])
    const cast: any = castSpell(game.seats, game.state, 1, 'Gargadon', getCardSpellDefinition(gargadon), {},
      getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    while (game.state.stack.length) expect((resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    const permanent = game.seats[0].battlefieldCards.find((card: any) => card.id === 'Gargadon')
    expect(permanent).toBeTruthy()
    expect(deriveCardCharacteristics(permanent, game.state.continuousEffects, game.seats, game.state).keywords)
      .toEqual(expect.arrayContaining(['Haste']))
  })

  it('Rift Bolt is suspended for {R} and deals 3 damage when cast from exile the next upkeep', () => {
    const game = table()
    const bolt = game.inHand('Rift Bolt')
    game.seats[0].manaCounters.red = 1
    expect(activateKeywordAbility(game.seats, game.state, 1, bolt.id, 'suspend').ok).toBe(true)
    expect(game.seats[0].exileCards[0]).toMatchObject({ id: 'Rift Bolt', timeCounters: 1 })
    game.nextUpkeep()
    expect(game.state.pendingKeywordChoice?.decision?.options).toEqual([
      expect.objectContaining({ id: 'Rift Bolt', zone: 'exile', free: true })])
    const cast: any = castSpell(game.seats, game.state, 1, 'Rift Bolt', getCardSpellDefinition(bolt), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    while (game.state.stack.length) expect((resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(17)
  })

  it('Augury Raven is foretold only during your turn and cast on a later turn for {1}{U}', () => {
    const game = table()
    const raven = game.inHand('Augury Raven')
    game.seats[0].manaCounters.colorless = 2
    game.state.activeSeatId = 2
    expect(activateKeywordAbility(game.seats, game.state, 1, raven.id, 'foretell').ok).toBe(false)
    game.state.activeSeatId = 1
    expect(activateKeywordAbility(game.seats, game.state, 1, raven.id, 'foretell').ok).toBe(true)
    expect(game.seats[0].exileCards[0]).toMatchObject({ id: 'Augury Raven', isForetoldFaceDown: true })
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 0, red: 0, green: 0, colorless: 1 }
    const definition = getCardSpellDefinition(raven)
    expect(castSpell(game.seats, game.state, 1, raven.id, definition, {}, [], { sourceZone: 'foretell' }).ok).toBe(false)
    game.state.turnNumber = 2
    const cast: any = castSpell(game.seats, game.state, 1, raven.id, definition, {}, [], { sourceZone: 'foretell' })
    expect(cast.ok, cast.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 0, colorless: 0 })
    while (game.state.stack.length) expect((resolveTopOfStack(game.seats, game.state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('Augury Raven')
  })
})
