import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC3: "Return target creature card from your graveyard to the battlefield.
// If it's an Angel, ..." and "Exile target card from a graveyard. If it was a
// creature card, ...": the card is read where the ability put it.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Defy Death', 'Return Upon the Tide', 'Scavenging Ooze', 'Serra Angel',
    'Grizzly Bears', 'Llanowar Elves', 'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, state, copy, cast }
}

describe('conditions on a targeted graveyard card (TC3)', () => {
  it('puts two +1/+1 counters on a returned Angel, not on another creature (Defy Death)', () => {
    const angel = table()
    angel.seats[0].graveyardCards.push(angel.copy('Serra Angel', 'angel'))
    angel.cast('Defy Death', 'angel')
    const returned = angel.seats[0].battlefieldCards.find((card: any) => card.id === 'angel')
    expect(returned).toBeTruthy()
    expect(returned.plusOneCounters ?? returned.counters?.['+1/+1']).toBe(2)
    const bears = table()
    bears.seats[0].graveyardCards.push(bears.copy('Grizzly Bears', 'bears'))
    bears.cast('Defy Death', 'bears')
    const other = bears.seats[0].battlefieldCards.find((card: any) => card.id === 'bears')
    expect(other).toBeTruthy()
    expect(other.plusOneCounters ?? other.counters?.['+1/+1'] ?? 0).toBe(0)
  })

  it('creates two Elf Warriors only for a returned Elf (Return Upon the Tide)', () => {
    const elf = table()
    elf.seats[0].graveyardCards.push(elf.copy('Llanowar Elves', 'elves'))
    elf.cast('Return Upon the Tide', 'elves')
    expect(elf.seats[0].battlefieldCards.map((card: any) => card.name).sort())
      .toEqual(['Elf Warrior', 'Elf Warrior', 'Llanowar Elves'])
    const bears = table()
    bears.seats[0].graveyardCards.push(bears.copy('Grizzly Bears', 'bears'))
    bears.cast('Return Upon the Tide', 'bears')
    expect(bears.seats[0].battlefieldCards.map((card: any) => card.name)).toEqual(['Grizzly Bears'])
  })

  it('grows and gains life only for an exiled creature card (Scavenging Ooze)', () => {
    const game = table()
    const ooze = game.copy('Scavenging Ooze', 'ooze')
    game.seats[0].battlefieldCards.push(ooze)
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'bears', 2), game.copy('Lightning Bolt', 'bolt', 2))
    const activate = (targetCardId: string) => {
      const activated: any = activateLandAbility(game.seats, game.state, 1, 'ooze', 0, targetCardId)
      expect(activated.ok, activated.error).toBe(true)
      const resolved: any = resolveTopOfStack(game.seats, game.state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    activate('bears')
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['bears'])
    expect(ooze.plusOneCounters ?? ooze.counters?.['+1/+1']).toBe(1)
    expect(game.seats[0].lifeTotal).toBe(21)
    activate('bolt')
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['bears', 'bolt'])
    expect(ooze.plusOneCounters ?? ooze.counters?.['+1/+1']).toBe(1)
    expect(game.seats[0].lifeTotal).toBe(21)
  })
})
