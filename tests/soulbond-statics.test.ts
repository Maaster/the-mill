import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SX5: soulbond statics, "as long as this creature is paired with another
// creature, each of those creatures gets +4/+4" (Wolfir Silverheart) and
// "both creatures have haste" (Lightning Mauler): this creature and its
// partner, while they are paired under one controller (702.95).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Wolfir Silverheart', 'Lightning Mauler', 'Grizzly Bears'])
})

function table() {
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain', activeSeatId: 1,
    prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId = 1) => {
    const permanent = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0,
      x: 0, y: 0, enteredTurnNumber: 0 }
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const derive = (permanent: any) => {
    refreshBattlefieldRuleEffects(seats, state)
    return deriveCardCharacteristics(permanent, state.continuousEffects, seats, state) as any
  }
  // The soulbond trigger of `entering`, pairing it with `partnerId`.
  const enterAndPair = (entering: any, partnerId: string) => {
    const event = { type: 'permanent-entered', cardId: entering.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).pendingKeywordChoice).toBe(true)
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
    const answered: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds: [partnerId] })
    expect(answered.ok, answered.error).toBe(true)
  }
  return { seats, state, put, derive, enterAndPair }
}

describe('soulbond statics', () => {
  it('gives both paired creatures +4/+4, and no other creature (Wolfir Silverheart)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    const other = game.put('Grizzly Bears', 'other-bears')
    const wolfir = game.put('Wolfir Silverheart', 'wolfir')
    expect([game.derive(wolfir).power, game.derive(wolfir).toughness]).toEqual([4, 4])
    game.enterAndPair(wolfir, 'bears')
    expect(wolfir.pairedCardId).toBe('bears')
    const partner = bears
    const unpaired = other
    expect([game.derive(wolfir).power, game.derive(wolfir).toughness]).toEqual([8, 8])
    expect([game.derive(partner).power, game.derive(partner).toughness]).toEqual([6, 6])
    expect([game.derive(unpaired).power, game.derive(unpaired).toughness]).toEqual([2, 2])
  })

  it('stops when control of the partner changes, and the pair ends (Lightning Mauler)', () => {
    const game = table()
    const bears = game.put('Grizzly Bears', 'bears')
    const mauler = game.put('Lightning Mauler', 'mauler')
    game.enterAndPair(mauler, 'bears')
    expect(mauler.pairedCardId).toBe('bears')
    expect(game.derive(bears).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('haste')
    expect(game.derive(mauler).keywords.map((keyword: string) => keyword.toLowerCase())).toContain('haste')
    // An opponent gains control of the Bears.
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card.id !== 'bears')
    game.seats[1].battlefieldCards.push(bears)
    expect(game.derive(bears).keywords.map((keyword: string) => keyword.toLowerCase())).not.toContain('haste')
    expect(game.derive(mauler).keywords.map((keyword: string) => keyword.toLowerCase())).not.toContain('haste')
    performStateBasedActions(game.seats, game.state)
    expect(mauler.pairedCardId).toBeUndefined()
    expect(bears.pairedCardId).toBeUndefined()
  })
})
