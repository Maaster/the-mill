import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B1D: the card's own conditional grants (613.1f): "Threshold — As long as
// ..., this creature has '...'" and level up's "LEVEL n+ ... {T}: ...". The
// ability exists only while the condition holds.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Possessed Aven', 'Kazandu Tuskcaller', 'Coral Merfolk', 'Grizzly Bears'])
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
  const put = (seatId: number, name: string, id: string) => {
    const card: any = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(card)
    refreshBattlefieldRuleEffects(seats, state)
    return card
  }
  return { seats, state, copy, put, resolve }
}

describe("the card's own conditional grants (B1D)", () => {
  it('Possessed Aven: with threshold it has "{2}{B}, {T}: Destroy target blue creature"; without, not', () => {
    const game = table()
    const aven = game.put(1, 'Possessed Aven', 'aven')
    game.put(2, 'Coral Merfolk', 'merfolk')
    game.seats[0].graveyardCards = Array.from({ length: 6 }, (_, index) => game.copy('Grizzly Bears', `grave-${index}`))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(getCardActivatedAbilities(aven, game.seats)).toHaveLength(0)
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'grave-6'))
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(getCardActivatedAbilities(aven, game.seats)).toHaveLength(1)
    Object.assign(game.seats[0].manaCounters, { colorless: 2, black: 1 })
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'aven', 0, 'merfolk')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(aven.rotation).toBe(90)
    expect(game.seats[1].battlefieldCards.map((card: any) => card.id)).not.toContain('merfolk')
    expect(game.seats[1].graveyardCards.map((card: any) => card.name)).toContain('Coral Merfolk')
  })

  it('Kazandu Tuskcaller: level 2 taps for one Elephant, level 6 for two; level 1 has no ability', () => {
    const game = table()
    const tuskcaller = game.put(1, 'Kazandu Tuskcaller', 'tuskcaller')
    const grants = () => getCardActivatedAbilities(tuskcaller, game.seats).filter((ability: any) => ability.grantedByStaticCardId)
    tuskcaller.levelCounters = 1
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(grants()).toHaveLength(0)
    tuskcaller.levelCounters = 2
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(grants()).toHaveLength(1)
    const grantIndex = () => getCardActivatedAbilities(tuskcaller, game.seats).findIndex((ability: any) => ability.grantedByStaticCardId)
    const index = grantIndex()
    const elephants = () => game.seats[0].battlefieldCards.filter((card: any) => card.isToken && card.name === 'Elephant')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'tuskcaller', index)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(elephants()).toHaveLength(1)
    tuskcaller.rotation = 0
    tuskcaller.levelCounters = 6
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(grants()).toHaveLength(1)
    const again: any = activateLandAbility(game.seats, game.state, 1, 'tuskcaller', grantIndex())
    expect(again.ok, again.error).toBe(true)
    game.resolve()
    expect(elephants()).toHaveLength(3)
  })
})
