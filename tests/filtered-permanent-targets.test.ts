import { beforeAll, describe, expect, it } from 'vitest'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Destroy, tap, untap and pump targets read as object filters (TF1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Airship Crash', "Eyeblight's Ending", 'Arbor Elf', 'Grizzly Bears', 'Llanowar Elves',
    'Serra Angel', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  const resolve = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targetCardId: string) => {
    const id = `${name}-${targetCardId}`
    const card = copy(name, id, 1)
    seats[0].handCards.push(card)
    const result: any = castSpell(seats, state, 1, id, getCardSpellDefinition(card), { targetCardId },
      getBattlefieldTriggeredAbilities, {})
    if (result.ok) resolve()
    else seats[0].handCards = seats[0].handCards.filter((item: any) => item.id !== id)
    return result
  }
  return { seats, state, copy, cast, resolve }
}

describe('filtered permanent targets', () => {
  it('destroys a creature with flying, not one without (Airship Crash)', () => {
    const game = table()
    const angel = game.copy('Serra Angel', 'angel', 2)
    const bear = game.copy('Grizzly Bears', 'bear', 2)
    game.seats[1].battlefieldCards.push(angel, bear)
    expect(game.cast('Airship Crash', 'bear').ok).toBe(false)
    expect(game.cast('Airship Crash', 'angel').ok).toBe(true)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['bear'])
  })

  it('destroys a non-Elf creature only (Eyeblight\'s Ending)', () => {
    const game = table()
    const elf = game.copy('Llanowar Elves', 'elf', 2)
    const bear = game.copy('Grizzly Bears', 'bear', 2)
    game.seats[1].battlefieldCards.push(elf, bear)
    expect(game.cast("Eyeblight's Ending", 'elf').ok).toBe(false)
    expect(game.cast("Eyeblight's Ending", 'bear').ok).toBe(true)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).toEqual(['elf'])
  })

  it('untaps a Forest, not another permanent (Arbor Elf)', () => {
    const game = table()
    const elf = game.copy('Arbor Elf', 'arbor', 1)
    const forest = game.copy('Forest', 'forest', 1)
    const bear = game.copy('Grizzly Bears', 'bear', 1)
    forest.rotation = 90
    bear.rotation = 90
    game.seats[0].battlefieldCards.push(elf, forest, bear)
    expect(activateLandAbility(game.seats, game.state, 1, 'arbor', 0, 'bear').ok).toBe(false)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'arbor', 0, 'forest')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(forest.rotation).toBe(0)
    expect(bear.rotation).toBe(90)
  })
})
