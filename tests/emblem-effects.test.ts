import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, getMaximumHandSize } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// EM1: an emblem's rule over permanents you control lasts the rest of the game,
// also after the planeswalker is gone and for permanents that arrive later;
// "you have no maximum hand size for the rest of the game".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Elspeth, Sun's Champion", "Praetor's Counsel", 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [],
    continuousEffects: [], replacementEffects: [] }
  const put = (name: string, id: string, ownerSeatId = 1, extra: Record<string, unknown> = {}) => {
    const card = { ...copy(name, id, ownerSeatId), ...extra }
    seats[ownerSeatId - 1].battlefieldCards.push(card)
    return card
  }
  const resolveAll = () => {
    while (state.stack.length) expect((resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities) as any).ok).toBe(true)
  }
  const stats = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, copy, put, resolveAll, stats }
}

describe('EM1: emblems and rest-of-game player rules', () => {
  it('Elspeth, Sun\'s Champion\'s emblem: your creatures get +2/+2 and flying, also later ones, after Elspeth is gone', () => {
    const game = table()
    game.put("Elspeth, Sun's Champion", 'elspeth', 1, { counters: { loyalty: 7 } })
    const mine = game.put('Grizzly Bears', 'mine')
    const theirs = game.put('Grizzly Bears', 'theirs', 2)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'elspeth', 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    destroyPermanentForRules(game.seats, game.state, 'elspeth')
    expect(game.seats[0].battlefieldCards.some((card: any) => card.id === 'elspeth')).toBe(false)
    const later = game.put('Grizzly Bears', 'later')
    Object.assign(game.state, { turnNumber: 6 })
    for (const card of [mine, later]) {
      expect(game.stats(card)).toMatchObject({ power: 4, toughness: 4 })
      expect(game.stats(card).keywords).toContain('Flying')
    }
    expect(game.stats(theirs)).toMatchObject({ power: 2, toughness: 2 })
    expect(game.stats(theirs).keywords).not.toContain('Flying')
  })

  it('Praetor\'s Counsel: no maximum hand size for you for the rest of the game', () => {
    const game = table()
    expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(7)
    const counsel = game.copy("Praetor's Counsel", 'counsel')
    game.seats[0].handCards.push(counsel)
    const cast: any = castSpell(game.seats, game.state, 1, 'counsel', getCardSpellDefinition(counsel), {}, getBattlefieldTriggeredAbilities, {})
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll()
    Object.assign(game.state, { turnNumber: 9, activeSeatId: 2 })
    expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(Infinity)
    expect(getMaximumHandSize(game.seats, 2, game.state)).toBe(7)
  })
})
