import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Play permissions (GP1, IM2): "you may cast target <card> from your graveyard
// this turn", with "exile it instead"; impulse draws that only allow casting
// spells.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Emry, Lurker of the Loch', 'Vohar, Vodalian Desecrator', 'Sol Ring', 'Shock',
    'Dream Pillager', 'Forest', 'Grizzly Bears'])
})

function table(library: string[] = []) {
  const copy = (name: string, id: string, extra: Record<string, unknown> = {}) => ({ ...structuredClone(cards.get(name)),
    id, ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0, ...extra })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: id === 1 ? library.map((name, index) => copy(name, `library-${index}`)) : [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolveAll = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const more = resolved.events ?? []
      queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
    }
  }
  const activate = (cardId: string, targetCardId?: string) => {
    const response: any = activateLandAbility(seats, state, 1, cardId, cardId === 'vohar' ? 1 : 0, targetCardId)
    expect(response.ok, response.error).toBe(true)
    resolveAll(response.events ?? [])
  }
  const cast = (cardId: string, sourceZone: string, targets: Record<string, unknown> = {}) => {
    const card = [...seats[0].graveyardCards, ...seats[0].exileCards, ...seats[0].handCards].find((item: any) => item.id === cardId)
    const response: any = castSpell(seats, state, 1, cardId, getCardSpellDefinition(card), targets, [], { sourceZone })
    if (response.ok) resolveAll(response.events ?? [])
    return response
  }
  return { seats, state, copy, resolveAll, activate, cast }
}

describe('play permissions', () => {
  it('casts the target artifact card from your graveyard this turn only (Emry, Lurker of the Loch)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Emry, Lurker of the Loch', 'emry'))
    game.seats[0].graveyardCards.push(game.copy('Sol Ring', 'ring'), game.copy('Sol Ring', 'other-ring'))
    expect(game.cast('ring', 'graveyardPermission').ok).toBe(false)
    game.activate('emry', 'ring')
    expect(game.cast('other-ring', 'graveyardPermission').ok).toBe(false)
    const response = game.cast('ring', 'graveyardPermission')
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('ring')
  })

  it('ends the permission with the turn (Emry, Lurker of the Loch)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Emry, Lurker of the Loch', 'emry'))
    game.seats[0].graveyardCards.push(game.copy('Sol Ring', 'ring'))
    game.activate('emry', 'ring')
    game.state.turnNumber = 3
    expect(game.cast('ring', 'graveyardPermission').ok).toBe(false)
  })

  it('exiles the spell instead of putting it into your graveyard (Vohar, Vodalian Desecrator)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Vohar, Vodalian Desecrator', 'vohar'))
    game.seats[0].graveyardCards.push(game.copy('Shock', 'shock'))
    game.activate('vohar', 'shock')
    const response = game.cast('shock', 'graveyardPermission', { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[1].lifeTotal).toBe(18)
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('shock')
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).not.toContain('shock')
  })

  it('lets you cast spells, not play lands, from the exiled cards (Dream Pillager)', () => {
    const game = table(['Forest', 'Grizzly Bears'])
    game.seats[0].battlefieldCards.push(game.copy('Dream Pillager', 'pillager'))
    game.resolveAll([{ type: 'damage-dealt', sourceCardId: 'pillager', targetSeatId: 2, amount: 2, combatDamage: true }])
    expect(game.seats[0].exileCards.map((card: any) => card.landImpulsePermission?.kind)).toEqual(['castNonland', 'castNonland'])
    expect(playBasicLand(game.seats, game.state, 1, 'library-0', { sourceZone: 'landImpulse' }).ok).toBe(false)
    const response = game.cast('library-1', 'landImpulse')
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('library-1')
  })

})
