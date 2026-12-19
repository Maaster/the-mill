import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SR1: "Delirium — This spell costs {2} less to cast if ...", "Metalcraft —
// ... {1} less ...", "This spell costs {1} less to cast during your turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Scour the Laboratory', 'Mental Modulation', 'Stoic Rebuttal', 'Opt',
    'Forest', 'Grizzly Bears', 'Sol Ring', 'Island'])
})

function table(pool: Record<string, number>) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  seats[0].manaCounters = { ...seats[0].manaCounters, ...pool }
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, id: string, targets: any = {}) => {
    const spell = copy(name, id)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities) as any
  }
  return { seats, state, copy, cast }
}

describe('conditional self cost reductions', () => {
  it('costs {2} less with delirium (Scour the Laboratory)', () => {
    const without = table({ blue: 2, colorless: 2 })
    without.seats[0].graveyardCards.push(without.copy('Forest', 'land'), without.copy('Grizzly Bears', 'creature'))
    expect(without.cast('Scour the Laboratory', 'scour').ok).toBe(false)

    const game = table({ blue: 2, colorless: 2 })
    game.seats[0].graveyardCards.push(game.copy('Forest', 'land'), game.copy('Grizzly Bears', 'creature'),
      game.copy('Sol Ring', 'artifact'), game.copy('Opt', 'instant'))
    const response = game.cast('Scour the Laboratory', 'scour')
    expect(response.ok, response.error).toBe(true)
    expect(Object.values(game.seats[0].manaCounters).every((amount) => amount === 0)).toBe(true)
  })

  it('costs {1} less during your turn only (Mental Modulation)', () => {
    const mine = table({ blue: 1 })
    mine.seats[1].battlefieldCards.push(mine.copy('Grizzly Bears', 'bears', 2))
    const response = mine.cast('Mental Modulation', 'modulation', { targetCardId: 'bears' })
    expect(response.ok, response.error).toBe(true)

    const theirs = table({ blue: 1 })
    theirs.seats[1].battlefieldCards.push(theirs.copy('Grizzly Bears', 'bears', 2))
    theirs.state.activeSeatId = 2
    const refused = theirs.cast('Mental Modulation', 'modulation', { targetCardId: 'bears' })
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/mana/i)
  })

  it('costs {1} less with three artifacts (Stoic Rebuttal)', () => {
    const counter = (artifacts: number) => {
      const game = table({ blue: 3 })
      for (let index = 0; index < artifacts; index += 1) game.seats[0].battlefieldCards.push(game.copy('Sol Ring', `ring-${index}`))
      // Opt first ({U}), then Stoic Rebuttal ({1}{U}{U}) with two blue left.
      expect(game.cast('Opt', 'opt').ok).toBe(true)
      return game.cast('Stoic Rebuttal', 'rebuttal', { stackObjectId: game.state.stack.at(-1).id })
    }
    const refused = counter(2)
    expect(refused.ok).toBe(false)
    expect(refused.error).toMatch(/mana/i)
    const response = counter(3)
    expect(response.ok, response.error).toBe(true)
  })
})
