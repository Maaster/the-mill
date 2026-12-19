import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { activateKeywordAbility } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics, isCreature } from '../server/rules-characteristics.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ED9: Equipment and Vehicle tokens, imported: Iron Hills Blacksmith's Axe
// (equip {2}), U.S.Agent's Sturdy Shield (attached to it), Mu Yanling's 3/2
// Vehicle (crew 1; flying from Mu Yanling).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Iron Hills Blacksmith', 'U.S.Agent, John Walker', 'Mu Yanling, Wind Rider', 'Grizzly Bears'])
})

function table() {
  const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1, rotation: 0,
    damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    const events = [{ type: 'permanent-entered', cardId: id, seatId: 1 }]
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    resolve()
  }
  const token = (name: string) => seats[0].battlefieldCards.find((card: any) => card.isToken && card.name === name)
  const size = (card: any) => deriveCardCharacteristics(card, state.continuousEffects, seats, state)
  return { seats, state, copy, resolve, enter, token, size }
}

describe('Equipment and Vehicle tokens (ED9)', () => {
  it("equips Iron Hills Blacksmith's Axe for {2}: +1/+0", () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(bears)
    game.enter('Iron Hills Blacksmith', 'blacksmith')
    const axe = game.token('Axe')
    game.seats[0].manaCounters.colorless = 2
    const equipped: any = activateKeywordAbility(game.seats, game.state, 1, axe.id, 'equip', 'bears')
    expect(equipped.ok, equipped.error).toBe(true)
    game.resolve()
    expect(axe.attachedToCardId).toBe('bears')
    expect(game.size(bears)).toMatchObject({ power: 3, toughness: 2 })
  })

  it("attaches U.S.Agent's Sturdy Shield to it: +1/+2", () => {
    const game = table()
    game.enter('U.S.Agent, John Walker', 'agent')
    const shield = game.token('Sturdy Shield')
    expect(shield.attachedToCardId).toBe('agent')
    const agent = game.seats[0].battlefieldCards.find((card: any) => card.id === 'agent')
    const printed = { power: Number(agent.power), toughness: Number(agent.toughness) }
    expect(game.size(agent)).toMatchObject({ power: printed.power + 1, toughness: printed.toughness + 2 })
  })

  it("crews Mu Yanling's 3/2 Vehicle with a creature; it has flying", () => {
    const game = table()
    const bears = game.copy('Grizzly Bears', 'bears')
    game.seats[0].battlefieldCards.push(bears)
    game.enter('Mu Yanling, Wind Rider', 'mu')
    const vehicle = game.token('Vehicle')
    expect(isCreature(vehicle, game.size(vehicle))).toBe(false)
    const crewed: any = activateKeywordAbility(game.seats, game.state, 1, vehicle.id, 'crew', undefined, [], ['bears'])
    expect(crewed.ok, crewed.error).toBe(true)
    game.resolve()
    expect(bears.rotation).toBe(90)
    expect(isCreature(vehicle, game.size(vehicle))).toBe(true)
    expect(game.size(vehicle)).toMatchObject({ power: 3, toughness: 2 })
    expect(game.size(vehicle).keywords).toContain('Flying')
  })
})
