import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics, isProtectedFromCard } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC27: protections a program grants, takes away or grants under a condition
// (Cephalid Snitch, Dominaria's Judgment), protection from
// non-Spirit creatures (Harbinger of Spring), and four more cards running from
// their import (Aberrant, Mawloc, Tyrant Guard: Ravenous as ZC22; Vilis,
// Broker of Blood: its -1/-1 ability).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Cephalid Snitch', "Dominaria's Judgment", 'Harbinger of Spring',
    'Aberrant', 'Mawloc', 'Tyrant Guard', 'Vilis, Broker of Blood', 'Grizzly Bears', 'Hill Giant', 'Plains', 'Lightning Bolt',
    'Soldier of the Pantheon', 'Kami of the Hunt', 'Forest', 'Murder'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 10 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = () => {
    for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
      if (state.pendingKeywordChoice) {
        const response: any = resolvePendingKeywordChoice(seats, state, 1, { value: 'yes' })
        expect(response.ok, response.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (seatId: number, name: string, id: string, targets: any = {}, choices: any = {}) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    state.prioritySeatId = seatId
    refreshBattlefieldRuleEffects(seats, state)
    const response: any = castSpell(seats, state, seatId, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities, choices)
    if (!response.ok) {
      seats[seatId - 1].handCards = seats[seatId - 1].handCards.filter((card: any) => card.id !== id)
      return false
    }
    resolveAll()
    return true
  }
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  const keywords = (id: string) => deriveCardCharacteristics(find(id), state.continuousEffects ?? [], seats, state).keywords
    .map((keyword: string) => keyword.toLowerCase())
  return { seats, state, copy, cast, resolveAll, find, keywords }
}

describe('protections a program grants, removes or grants under a condition', () => {
  it('takes protection from black away until end of turn (Cephalid Snitch)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Cephalid Snitch', 'snitch'))
    game.seats[1].battlefieldCards.push(game.copy('Soldier of the Pantheon', 'soldier', 2))
    game.state.continuousEffects.push({ id: 'pro-black', sourceCardId: 'soldier', controllerSeatId: 2, targetCardId: 'soldier',
      layer: 'ability', operation: { type: 'addKeyword', keyword: 'Protection from black' }, duration: 'untilEndOfTurn' })
    expect(game.cast(1, 'Murder', 'murder-1', { targetCardId: 'soldier' })).toBe(false)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'snitch', 0, 'soldier')
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.keywords('soldier')).not.toContain('protection from black')
    expect(game.cast(1, 'Murder', 'murder-2', { targetCardId: 'soldier' })).toBe(true)
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toContain('soldier')
  })

  it('gives your creatures protection from white only while you control a Plains (Dominaria\'s Judgment)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Plains', 'plains'))
    expect(game.cast(1, "Dominaria's Judgment", 'judgment')).toBe(true)
    expect(game.keywords('bears')).toContain('protection from white')
    expect(game.keywords('bears')).not.toContain('protection from green')
  })

  it('is protected from non-Spirit creatures only (Harbinger of Spring)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Harbinger of Spring', 'harbinger'))
    const characteristics = deriveCardCharacteristics(game.find('harbinger'), [], game.seats, game.state)
    const bears = game.copy('Grizzly Bears', 'bears', 2)
    const kami = game.copy('Kami of the Hunt', 'kami', 2)
    const bolt = game.copy('Lightning Bolt', 'bolt', 2)
    const of = (card: any) => deriveCardCharacteristics(card, [], game.seats, game.state)
    expect(isProtectedFromCard(characteristics, bears, of(bears))).toBe(true)
    expect(isProtectedFromCard(characteristics, kami, of(kami))).toBe(false)
    expect(isProtectedFromCard(characteristics, bolt, of(bolt))).toBe(false)
  })
})

describe('four more cards running from their import', () => {
  it('enter with X +1/+1 counters (Aberrant, Mawloc, Tyrant Guard)', () => {
    for (const [name, id] of [['Aberrant', 'aberrant'], ['Mawloc', 'mawloc'], ['Tyrant Guard', 'guard']]) {
      const game = table()
      expect(game.cast(1, name, id, {}, { xValue: 2 })).toBe(true)
      expect(game.find(id)?.plusOneCounters).toBe(2)
    }
  })

  it('gives target creature -1/-1 for {B} and 2 life (Vilis, Broker of Blood)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Vilis, Broker of Blood', 'vilis'))
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'vilis', 0, 'giant')
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.seats[0].lifeTotal).toBe(18)
    const giant = deriveCardCharacteristics(game.find('giant'), game.state.continuousEffects, game.seats, game.state)
    expect([giant.power, giant.toughness]).toEqual([2, 2])
  })
})
