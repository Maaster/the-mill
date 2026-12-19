import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GA1: abilities granted by statics (613.1f): an Aura's and an Equipment's
// "enchanted / equipped creature has '<ability>'". The ability is the
// creature's: its controller activates it, "this creature" is the creature,
// and it is gone when the attachment leaves.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Arcane Teachings', 'Wrench', 'Diamond Pick-Axe', "Multani's Harmony", 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  const put = (seatId: number, name: string, id: string, attachedToCardId?: string) => {
    const card: any = copy(name, id, seatId)
    if (attachedToCardId) card.attachedToCardId = attachedToCardId
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  const trigger = (events: any[]) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  return { seats, state, put, resolve, trigger }
}

describe('abilities granted by statics (GA1)', () => {
  it('Arcane Teachings: the enchanted creature taps to deal 1 damage to any target; gone without the Aura', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    expect(getCardActivatedAbilities(bears, game.seats)).toHaveLength(0)
    const aura = game.put(1, 'Arcane Teachings', 'aura', 'bears')
    expect(getCardActivatedAbilities(bears, game.seats)).toHaveLength(1)
    expect(deriveCardCharacteristics(bears, game.state.continuousEffects, game.seats, game.state))
      .toMatchObject({ power: 4, toughness: 4 })
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'bears', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    expect(bears.rotation).toBe(90)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(19)
    // The Aura leaves: the creature no longer has the ability.
    game.seats[0].battlefieldCards = game.seats[0].battlefieldCards.filter((card: any) => card !== aura)
    expect(getCardActivatedAbilities(bears, game.seats)).toHaveLength(0)
  })

  it("an opponent's Aura on your creature: you activate the ability, the Aura's controller can't", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Arcane Teachings', 'aura', 'bears')
    const theirs: any = activateLandAbility(game.seats, game.state, 2, 'bears', 0, undefined, undefined, 1)
    expect(theirs.ok).toBe(false)
    const yours: any = activateLandAbility(game.seats, game.state, 1, 'bears', 0, undefined, undefined, 2)
    expect(yours.ok, yours.error).toBe(true)
    game.resolve()
    expect(game.seats[1].lifeTotal).toBe(19)
  })

  it('Wrench: the equipped creature has "{3}, {T}: Tap target creature"; Wrench keeps its own ability', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const wrench = game.put(1, 'Wrench', 'wrench', 'bears')
    const target = game.put(2, 'Grizzly Bears', 'their-bears')
    expect(getCardActivatedAbilities(wrench, game.seats)).toHaveLength(1)
    game.seats[0].manaCounters.colorless = 3
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'bears', 0, 'their-bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(bears.rotation).toBe(90)
    expect(target.rotation).toBe(90)
    expect(game.seats[0].manaCounters.colorless).toBe(0)
  })

  it("Multani's Harmony: the enchanted creature taps for one mana of any color", () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, "Multani's Harmony", 'aura', 'bears')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'bears', 0, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'green')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(bears.rotation).toBe(90)
    expect(game.seats[0].manaCounters.green).toBe(1)
  })

  it('Diamond Pick-Axe: the equipped creature attacking creates a Treasure for its controller; unequipped, nothing', () => {
    const game = table()
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const axe = game.put(1, 'Diamond Pick-Axe', 'axe', 'bears')
    game.trigger([{ type: 'creature-attacks', cardId: 'bears', seatId: 1, defenderSeatId: 2 }])
    const treasures = () => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Treasure')
    expect(treasures()).toHaveLength(1)
    delete axe.attachedToCardId
    game.trigger([{ type: 'creature-attacks', cardId: bears.id, seatId: 1, defenderSeatId: 2 }])
    expect(treasures()).toHaveLength(1)
  })
})
