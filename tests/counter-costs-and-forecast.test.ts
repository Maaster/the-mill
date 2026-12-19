import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateKeywordAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

// SN4: "Put a -1/-1 counter on this creature: Untap this creature" (Devoted
// Druid), "Remove a +1/+1 counter from this creature: Add {C}" (Workhorse) and
// Forecast from the hand during your upkeep (Spirit en-Dal).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Devoted Druid', 'Workhorse', 'Grizzly Bears'])
  // With its catalog keyword costs (keyword_costs), as the table's cards have them.
  const [spirit] = await loadCommanderCardProfiles(['Spirit en-Dal'])
  cards.set('Spirit en-Dal', spirit)
})

const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], manaCounters: { ...EMPTY } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    state.prioritySeatId = 1
  }
  const activate = (cardId: string, index: number) => {
    const activated: any = activateLandAbility(seats, state, 1, cardId, index)
    expect(activated.ok, activated.error).toBe(true)
    resolve()
  }
  return { seats, state, copy, resolve, activate }
}

describe('counter costs and Forecast', () => {
  it('puts a -1/-1 counter on Devoted Druid to untap it', () => {
    const game = table()
    const druid = game.copy('Devoted Druid', 'druid')
    game.seats[0].battlefieldCards.push(druid)
    game.activate('druid', 0)
    expect(game.seats[0].manaCounters.green).toBe(1)
    expect(druid.rotation).toBe(90)
    game.activate('druid', 1)
    expect(druid.rotation).toBe(0)
    expect(deriveCardCharacteristics(druid, game.state.continuousEffects, game.seats, game.state))
      .toMatchObject({ power: -1, toughness: 1 })
  })

  it('removes a +1/+1 counter from Workhorse for {C}, and not without one', () => {
    const game = table()
    const workhorse = { ...game.copy('Workhorse', 'workhorse'), plusOneCounters: 1 }
    game.seats[0].battlefieldCards.push(workhorse)
    game.activate('workhorse', 0)
    expect(game.seats[0].manaCounters.colorless).toBe(1)
    expect(workhorse.plusOneCounters ?? 0).toBe(0)
    expect((activateLandAbility(game.seats, game.state, 1, 'workhorse', 0) as any).ok).toBe(false)
  })

  it('activates Forecast from the hand during your upkeep only (Spirit en-Dal)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Spirit en-Dal', 'spirit'))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[0].manaCounters = { ...EMPTY, white: 2, colorless: 2 }
    expect((activateKeywordAbility(game.seats, game.state, 1, 'spirit', 'forecast', 'bears') as any).ok).toBe(false)
    game.state.step = 'upkeep'
    const activated: any = activateKeywordAbility(game.seats, game.state, 1, 'spirit', 'forecast', 'bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    const bears = game.seats[0].battlefieldCards[0]
    expect(deriveCardCharacteristics(bears, game.state.continuousEffects, game.seats, game.state).keywords).toContain('Shadow')
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['spirit'])
    // Once each turn.
    expect((activateKeywordAbility(game.seats, game.state, 1, 'spirit', 'forecast', 'bears') as any).ok).toBe(false)
  })

  it('casts Spirit en-Dal from the hand (its permanent spell comes from the import)', () => {
    const game = table()
    const spirit = game.copy('Spirit en-Dal', 'spirit')
    game.seats[0].handCards.push(spirit)
    game.seats[0].manaCounters = { ...EMPTY, white: 1, colorless: 3 }
    const cast: any = castSpell(game.seats, game.state, 1, 'spirit', getCardSpellDefinition(spirit), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['spirit'])
  })
})
