import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// TC4: "If the sacrificed permanent was an artifact, ...": the permanent
// sacrificed to pay the cost, as it last existed on the battlefield (608.2h).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Foundry Helix', 'Splitting the Powerstone', 'Thallid Omnivore',
    'Lyzolda, the Blood Witch', 'Sol Ring', 'Mox Amber', 'Grizzly Bears', 'Goblin Piker', 'Gravedigger'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Grizzly Bears', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (name: string, id: string) => {
    const card = copy(name, id)
    seats[0].battlefieldCards.push(card)
    return card
  }
  const resolveAll = () => {
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, sacrificed: string, targets: object = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, { costs: { payments: [{ cardIds: [sacrificed] }] } })
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const activate = (cardId: string, sacrificed: string, targetSeatId?: number) => {
    const response: any = activateLandAbility(seats, state, 1, cardId, 0, undefined, undefined, targetSeatId,
      undefined, undefined, undefined, undefined, undefined, [sacrificed])
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const graveyard = () => seats[0].graveyardCards.map((card: any) => card.id)
  return { seats, state, copy, put, cast, activate, graveyard }
}

describe('conditions on the sacrificed permanent (TC4)', () => {
  it('gains 4 life only when the sacrificed permanent was an artifact (Foundry Helix)', () => {
    const artifact = table()
    artifact.put('Sol Ring', 'ring')
    artifact.cast('Foundry Helix', 'ring', { targetSeatId: 2 })
    expect(artifact.graveyard()).toContain('ring')
    expect(artifact.seats.map((seat: any) => seat.lifeTotal)).toEqual([24, 16])
    const creature = table()
    creature.put('Grizzly Bears', 'bears')
    creature.cast('Foundry Helix', 'bears', { targetSeatId: 2 })
    expect(creature.graveyard()).toContain('bears')
    expect(creature.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 16])
  })

  it('draws a card only when the sacrificed artifact was legendary (Splitting the Powerstone)', () => {
    const legendary = table()
    legendary.put('Mox Amber', 'mox')
    legendary.cast('Splitting the Powerstone', 'mox')
    expect(legendary.seats[0].handCards).toHaveLength(1)
    expect(legendary.seats[0].battlefieldCards.filter((card: any) => card.name === 'Powerstone')).toHaveLength(2)
    const plain = table()
    plain.put('Sol Ring', 'ring')
    plain.cast('Splitting the Powerstone', 'ring')
    expect(plain.seats[0].handCards).toHaveLength(0)
  })

  it('gains 2 life only when a Saproling was sacrificed (Thallid Omnivore)', () => {
    const saproling = table()
    saproling.put('Thallid Omnivore', 'omnivore')
    Object.assign(saproling.put('Grizzly Bears', 'saproling'),
      { name: 'Saproling', type_line: 'Token Creature — Saproling', isToken: true, power: '1', toughness: '1' })
    saproling.activate('omnivore', 'saproling')
    expect(saproling.seats[0].battlefieldCards.map((card: any) => card.id)).toEqual(['omnivore'])
    expect(saproling.seats[0].lifeTotal).toBe(22)
    const bears = table()
    bears.put('Thallid Omnivore', 'omnivore')
    bears.put('Grizzly Bears', 'bears')
    bears.activate('omnivore', 'bears')
    expect(bears.graveyard()).toEqual(['bears'])
    expect(bears.seats[0].lifeTotal).toBe(20)
  })

  it('deals damage for a red creature and draws for a black one (Lyzolda, the Blood Witch)', () => {
    const red = table()
    red.put('Lyzolda, the Blood Witch', 'lyzolda')
    red.put('Goblin Piker', 'piker')
    red.activate('lyzolda', 'piker', 2)
    expect(red.seats[1].lifeTotal).toBe(18)
    expect(red.seats[0].handCards).toHaveLength(0)
    const black = table()
    black.put('Lyzolda, the Blood Witch', 'lyzolda')
    black.put('Gravedigger', 'digger')
    black.activate('lyzolda', 'digger', 2)
    expect(black.seats[1].lifeTotal).toBe(20)
    expect(black.seats[0].handCards).toHaveLength(1)
  })
})
