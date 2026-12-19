import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardActivatedAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// B1E: "Commander creatures you own have ..." (your commander, 903.3) and
// soulbond's "As long as this creature is paired with another creature, each
// of those creatures has ..." (702.95).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Tavern Brawler', 'Stonewright', 'Grizzly Bears', 'Mountain'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [], commanderCard: null,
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
const stats = (game: any, card: any) => deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state)

describe('grants to your commander and a soulbond pair (B1E)', () => {
  it("Tavern Brawler: your commander's upkeep trigger exiles the top card and pumps it; a non-commander has none", () => {
    const game = table()
    game.put(1, 'Tavern Brawler', 'brawler')
    const commander = game.put(1, 'Grizzly Bears', 'commander')
    game.put(1, 'Grizzly Bears', 'other')
    game.put(2, 'Grizzly Bears', 'their-commander')
    game.seats[0].commanderCard = { id: 'commander' }
    game.seats[1].commanderCard = { id: 'their-commander' }
    game.seats[0].mainDeck = [game.copy('Grizzly Bears', 'library-top')]
    game.seats[1].mainDeck = [game.copy('Grizzly Bears', 'their-library-top', 2)]
    refreshBattlefieldRuleEffects(game.seats, game.state)
    const upkeep = (seatId: number, cardId: string) => {
      const events = [{ type: 'upkeep-begins', cardId, seatId }]
      queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
      game.resolve()
    }
    upkeep(1, 'other')
    expect(game.seats[0].exileCards).toHaveLength(0)
    game.state.activeSeatId = 2
    upkeep(2, 'their-commander')
    expect(game.seats[1].exileCards).toHaveLength(0)
    game.state.activeSeatId = 1
    upkeep(1, 'commander')
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('library-top')
    expect(stats(game, commander).power).toBe(4)
  })

  it('Stonewright: paired, both creatures have "{R}: This creature gets +1/+0"; unpaired, neither', () => {
    const game = table()
    const stonewright = game.put(1, 'Stonewright', 'stonewright')
    const bears = game.put(1, 'Grizzly Bears', 'bears')
    const pumps = (card: any) => getCardActivatedAbilities(card, game.seats).filter((ability: any) => ability.grantedByStaticCardId)
    expect(pumps(stonewright)).toHaveLength(0)
    expect(pumps(bears)).toHaveLength(0)
    stonewright.pairedCardId = 'bears'
    bears.pairedCardId = 'stonewright'
    refreshBattlefieldRuleEffects(game.seats, game.state)
    expect(pumps(stonewright)).toHaveLength(1)
    expect(pumps(bears)).toHaveLength(1)
    game.seats[0].manaCounters.red = 1
    const index = getCardActivatedAbilities(bears, game.seats).findIndex((ability: any) => ability.grantedByStaticCardId)
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'bears', index)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(stats(game, bears).power).toBe(3)
    expect(stats(game, stonewright).power).toBe(1)
  })
})
