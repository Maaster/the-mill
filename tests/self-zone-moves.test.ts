import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZS1: zone-change steps that move the ability's own card: "return this card
// from your graveyard to your hand" activated from a graveyard, "you may pay
// {1}{B}. If you do, return it to the battlefield tapped", and "return this
// creature to its owner's hand".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Vineweft', 'Salvage Titan', 'Tenacious Dead', 'Mirozel', 'Shock', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (zone: 'battlefieldCards' | 'graveyardCards' | 'handCards', name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1][zone].push(card)
    return card
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  // Resolve the stack, queueing triggers; pay costs or decline as `answer` says.
  const resolveAll = (events: any[], answer = 'pay') => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      let resolved: any = state.pendingKeywordChoice
        ? resolvePendingKeywordChoice(seats, state, state.pendingKeywordChoice.decision?.chooserSeatId ?? 1, { value: answer })
        : resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const more = resolved.events ?? []
      queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
      resolved = null
    }
  }
  const cast = (name: string, id: string, targets: Record<string, unknown>, answer?: string) => {
    const spell = put('handCards', name, id)
    seats[0].manaCounters.red += 1
    const response: any = castSpell(seats, state, 1, id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolveAll(response.events ?? [], answer)
  }
  return { seats, state, put, ids, resolveAll, cast }
}

describe('zone change steps on the card itself', () => {
  it('returns Vineweft from the graveyard to its owner\'s hand', () => {
    const game = table()
    game.put('graveyardCards', 'Vineweft', 'weft')
    game.seats[0].manaCounters = { ...game.seats[0].manaCounters, green: 1, colorless: 4 }
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'weft', 0)
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll(activated.events ?? [])
    expect(game.ids(game.seats[0].handCards)).toEqual(['weft'])
    expect(game.seats[0].graveyardCards).toEqual([])
  })

  it('exiles three artifact cards from the graveyard to return Salvage Titan to its owner\'s hand', () => {
    const game = table()
    game.put('graveyardCards', 'Salvage Titan', 'titan')
    for (const id of ['ring-1', 'ring-2', 'ring-3']) game.put('graveyardCards', 'Sol Ring', id)
    const activate = (cardIds: string[]) => activateLandAbility(game.seats, game.state, 1, 'titan', 0, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, [{ cardIds }]) as any
    expect(activate(['ring-1', 'ring-2']).ok).toBe(false)
    const activated = activate(['ring-1', 'ring-2', 'ring-3'])
    expect(activated.ok, activated.error).toBe(true)
    expect(game.ids(game.seats[0].exileCards)).toEqual(['ring-1', 'ring-2', 'ring-3'])
    game.resolveAll(activated.events ?? [])
    expect(game.ids(game.seats[0].handCards)).toEqual(['titan'])
  })

  it('returns Tenacious Dead tapped when its controller pays {1}{B}, and leaves it in the graveyard otherwise', () => {
    for (const answer of ['pay', 'decline']) {
      const game = table()
      game.put('battlefieldCards', 'Tenacious Dead', 'dead')
      game.seats[0].manaCounters = { ...game.seats[0].manaCounters, black: 1, colorless: 1 }
      game.cast('Shock', 'shock', { targetCardId: 'dead' }, answer)
      if (answer === 'pay') {
        expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'dead')).toMatchObject({ rotation: 90, damageMarked: 0 })
        expect(game.seats[0].manaCounters).toMatchObject({ black: 0, colorless: 0 })
      } else {
        expect(game.ids(game.seats[0].graveyardCards)).toContain('dead')
        expect(game.seats[0].battlefieldCards).toEqual([])
      }
    }
  })

  it('returns Mirozel to its owner\'s hand when it becomes a target, so the spell does nothing', () => {
    const game = table()
    game.put('battlefieldCards', 'Mirozel', 'mirozel', 2)
    game.cast('Shock', 'shock', { targetCardId: 'mirozel' })
    expect(game.ids(game.seats[1].handCards)).toEqual(['mirozel'])
    expect(game.seats[1].battlefieldCards).toEqual([])
    expect(game.seats[1].lifeTotal).toBe(20)
  })
})
