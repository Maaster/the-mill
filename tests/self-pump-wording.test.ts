import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TG10: a self-modification step on a permanent's ability targets the card
// itself where the Oracle text says so: "it gets",
// "he gets", "<short name> gets", "<name> gains", "loses defender and gains".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Viashino Firstblade', 'Knighted Myr', 'Silverquill Pledgemage', 'Shock', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [1, 2].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const permanent = (name: string, id: string) => {
    const card = copy(name, id, 1)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const characteristics = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state) as any
  return { seats, state, copy, permanent, resolveAll, characteristics }
}

describe('a modification step on the card itself (TG10)', () => {
  it('gets +2/+2 as it enters (Viashino Firstblade)', () => {
    const game = table()
    const viashino = game.permanent('Viashino Firstblade', 'viashino')
    const event = { type: 'permanent-entered', cardId: viashino.id, seatId: 1 }
    queueTriggeredAbilities(game.seats, game.state, [event], getBattlefieldTriggeredAbilities(game.seats, [event], game.state))
    game.resolveAll()
    const after = game.characteristics(viashino)
    expect([after.power, after.toughness]).toEqual([4, 4])
  })

  it('gains double strike when a +1/+1 counter is put on it (Knighted Myr)', () => {
    const game = table()
    const myr = game.permanent('Knighted Myr', 'myr')
    const response: any = activateLandAbility(game.seats, game.state, 1, 'myr', 0)
    expect(response.ok, response.error).toBe(true)
    game.resolveAll()
    expect(game.characteristics(myr).keywords).toContain('Double Strike')
  })

  it('gains your choice of flying or lifelink (Silverquill Pledgemage)', () => {
    const game = table()
    const pledgemage = game.permanent('Silverquill Pledgemage', 'pledgemage')
    const shock = game.copy('Shock', 'shock', 1)
    game.seats[0].handCards.push(shock)
    const cast: any = castSpell(game.seats, game.state, 1, 'shock', getCardSpellDefinition(shock), { targetSeatId: 2 },
      getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    const resolved: any = resolveTopOfStack(game.seats, game.state)
    expect(resolved.ok, resolved.error).toBe(true)
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision?.type).toBe('chooseMode')
    const lifelink = Number(decision.options.find((option: any) => option.label === 'Lifelink').value)
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: String(lifelink) }).ok).toBe(true)
    expect(game.characteristics(pledgemage).keywords).toContain('Lifelink')
    expect(game.characteristics(pledgemage).keywords).not.toContain('Flying')
  })
})
