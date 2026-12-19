import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// HM1: imported cards whose own mana cost has hybrid symbols. {R/G} is paid
// with either color, {2/R} with two generic mana or one red (rule 107.4e).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Burning-Tree Emissary', 'Flame Javelin', 'Drain the Well', 'Unmake', 'Grizzly Bears',
    'Forest'])
})

function table(mana: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0, ...(id === 1 ? mana : {}) } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const inHand = (name: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    return spell
  }
  const cast = (spell: any, targets: object, hybridManaPayments?: string[]) => castSpell(seats, state, 1, spell.id,
    getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities,
    hybridManaPayments ? { hybridManaPayments } : {})
  // Resolve the stack, putting the triggers each resolution causes on it.
  const resolveAll = () => {
    while (state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
  }
  return { seats, state, copy, inHand, cast, resolveAll }
}

describe('hybrid mana in an imported card\'s cost', () => {
  it('casts a permanent paying each {R/G} with a color of its choice (Burning-Tree Emissary)', () => {
    const game = table({ red: 1, green: 1 })
    const emissary = game.inHand('Burning-Tree Emissary')
    expect(getCardSpellDefinition(emissary)).toMatchObject({ manaCost: { generic: 0 },
      hybridManaSymbols: [{ options: ['red', 'green'] }, { options: ['red', 'green'] }] })
    // Every hybrid symbol needs a payment, from mana that is there.
    expect(game.cast(emissary, {}).ok).toBe(false)
    expect(game.cast(emissary, {}, ['red', 'red']).ok).toBe(false)
    const response: any = game.cast(emissary, {}, ['red', 'green'])
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, green: 0 })
    game.resolveAll()
    expect(game.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Burning-Tree Emissary'])
    // Its enters trigger adds {R}{G}.
    expect(game.seats[0].manaCounters).toMatchObject({ red: 1, green: 1 })
  })

  it('pays {2/R} with two generic mana or one red (Flame Javelin)', () => {
    const game = table({ red: 1, colorless: 4 })
    const javelin = game.inHand('Flame Javelin')
    const response: any = game.cast(javelin, { targetSeatId: 2 }, ['red', 'generic', 'generic'])
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ red: 0, colorless: 0 })
    game.resolveAll()
    expect(game.seats[1].lifeTotal).toBe(16)
  })

  it('pays {W/B}{W/B}{W/B} with any mix of white and black (Unmake)', () => {
    // Its old definition charged exactly {W}{B}{B}.
    for (const payments of [['white', 'white', 'white'], ['black', 'black', 'black'], ['white', 'black', 'black']]) {
      const game = table({ white: 3, black: 3 })
      game.seats[1].battlefieldCards.push(game.copy('Grizzly Bears', 'bears', 2))
      const response: any = game.cast(game.inHand('Unmake'), { targetCardId: 'bears' }, payments)
      expect(response.ok, response.error).toBe(true)
      expect(game.seats[0].manaCounters).toMatchObject({
        white: 3 - payments.filter((color) => color === 'white').length,
        black: 3 - payments.filter((color) => color === 'black').length })
      game.resolveAll()
      expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    }
  })

  it('casts a sorcery with generic and hybrid mana (Drain the Well)', () => {
    const game = table({ black: 1, green: 1, colorless: 2 })
    game.seats[1].battlefieldCards.push(game.copy('Forest', 'forest', 2))
    const drain = game.inHand('Drain the Well')
    expect(game.cast(drain, { targetCardId: 'forest' }, ['black', 'black']).ok).toBe(false)
    const response: any = game.cast(drain, { targetCardId: 'forest' }, ['black', 'green'])
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters).toMatchObject({ black: 0, green: 0, colorless: 0 })
    game.resolveAll()
    expect(game.seats[1].battlefieldCards).toEqual([])
    expect(game.seats[0].lifeTotal).toBe(22)
  })
})
