import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RV1: activated abilities labelled with an ability word or flavor word
// (Cohort, Endurant, Sleight of Hand, Stunning Strike) play like unlabelled ones.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(["Tymora's Invoker", 'Malakir Soothsayer', 'Arco-Flagellant', 'Half-Elf Monk',
    'Grizzly Bears', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  for (const index of [1, 2, 3]) seats[0].mainDeck.push(copy('Island', `deck-${index}`))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const activate = (cardId: string, options: { targetCardId?: string, costPayments?: { cardIds: string[] }[] } = {}) =>
    activateLandAbility(seats, state, 1, cardId, 0, options.targetCardId, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
  const resolve = () => {
    const resolved = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, put, activate, resolve }
}

describe('ability-word activated abilities (RV1)', () => {
  it("draws two cards for {8} (Tymora's Invoker, Sleight of Hand)", () => {
    const game = table()
    game.put("Tymora's Invoker", 'invoker')
    game.seats[0].manaCounters.colorless = 7
    expect(game.activate('invoker').ok).toBe(false)
    game.seats[0].manaCounters.colorless = 8
    const activated = game.activate('invoker')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[0].handCards.map((card: any) => card.id)).toHaveLength(2)
  })

  it('taps another untapped Ally to draw a card and lose 1 life (Malakir Soothsayer, Cohort)', () => {
    const game = table()
    game.put('Malakir Soothsayer', 'soothsayer')
    game.put('Grizzly Bears', 'bear')
    expect(game.activate('soothsayer', { costPayments: [{ cardIds: ['bear'] }] }).ok).toBe(false)
    game.put('Malakir Soothsayer', 'ally')
    const activated = game.activate('soothsayer', { costPayments: [{ cardIds: ['ally'] }] })
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.rotation === 90).map((card: any) => card.id).sort())
      .toEqual(['ally', 'soothsayer'])
    game.resolve()
    expect(game.seats[0].handCards).toHaveLength(1)
    expect(game.seats[0].lifeTotal).toBe(17 + 2)
  })

  it('pays 3 life to gain indestructible until end of turn (Arco-Flagellant, Endurant)', () => {
    const game = table()
    const arco = game.put('Arco-Flagellant', 'arco')
    const activated = game.activate('arco')
    expect(activated.ok, activated.error).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(17)
    game.resolve()
    expect(deriveCardCharacteristics(arco, game.state.continuousEffects, game.seats, game.state).keywords).toContain('Indestructible')
  })

  it('taps target creature (Half-Elf Monk, Stunning Strike)', () => {
    const game = table()
    game.put('Half-Elf Monk', 'monk')
    game.put('Grizzly Bears', 'their-bear', 2)
    game.seats[0].manaCounters.white = 2
    const activated = game.activate('monk', { targetCardId: 'their-bear' })
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.seats[1].battlefieldCards[0].rotation).toBe(90)
  })
})
