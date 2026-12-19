import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardKeywordAbilitySummary } from '../server/card-rules.mjs'
import { activateKeywordAbility, createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

// KT1: imported Ninjutsu {cost} (702.49a) and Commander ninjutsu (702.49d):
// return an unblocked attacker you control to hand, and put the Ninja onto the
// battlefield tapped and attacking.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Nezumi Prowler', 'Ninja of the New Moon', 'Grizzly Bears'])
  // The catalog's keyword costs (Commander ninjutsu {U}{B}) come with the full profile.
  const [yuriko] = await loadCommanderCardProfiles(["Yuriko, the Tiger's Shadow"])
  cards.set("Yuriko, the Tiger's Shadow", yuriko)
})

function table(blockersFinalized = true) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const bears = copy('Grizzly Bears', 'bears')
  bears.rotation = 90
  seats[0].battlefieldCards.push(bears)
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareBlockers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [],
    attackersFinalized: true, blockersFinalized, attackers: [{ cardId: 'bears', defenderSeatId: 2 }], blockers: [] }
  return { seats, state, copy }
}

describe('imported Ninjutsu', () => {
  it('swaps an unblocked attacker for the Ninja, which enters attacking and triggers (Nezumi Prowler)', () => {
    const game = table()
    const prowler = game.copy('Nezumi Prowler', 'prowler')
    game.seats[0].handCards.push(prowler)
    expect(getCardKeywordAbilitySummary(prowler, game.seats)?.ninjutsu).toMatchObject({
      keyword: 'Ninjutsu', sourceZone: 'hand', manaCost: { generic: 1, black: 1 } })
    // {1}{B} isn't available yet.
    game.seats[0].manaCounters.black = 1
    expect(activateKeywordAbility(game.seats, game.state, 1, 'prowler', 'ninjutsu', 'bears').ok).toBe(false)
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['prowler'])
    game.seats[0].manaCounters.red = 1
    const response: any = activateKeywordAbility(game.seats, game.state, 1, 'prowler', 'ninjutsu', 'bears')
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].handCards.map((card: any) => card.id).sort()).toEqual(['bears', 'prowler'])
    expect(game.seats[0].manaCounters).toMatchObject({ black: 0, red: 0 })
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    const entered = game.seats[0].battlefieldCards.find((card: any) => card.id === 'prowler')
    expect(entered).toMatchObject({ rotation: 90 })
    expect(game.state.attackers).toEqual([{ cardId: 'prowler', defenderSeatId: 2 }])
    // Its own "when this creature enters" trigger (deathtouch and lifelink to a creature you control).
    const event = { type: 'permanent-entered', cardId: 'prowler', seatId: 1 }
    const triggers = getBattlefieldTriggeredAbilities(game.seats, [event], game.state)
    expect(triggers.some((trigger: any) => trigger.sourceCardId === 'prowler' || trigger.cardId === 'prowler')).toBe(true)
    expect(queueTriggeredAbilities(game.seats, game.state, [event], triggers)).toBeGreaterThanOrEqual(1)
  })

  it('needs an unblocked attacker after blockers are declared (Ninja of the New Moon)', () => {
    const game = table(false)
    const ninja = game.copy('Ninja of the New Moon', 'ninja')
    game.seats[0].handCards.push(ninja)
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 4, red: 0, green: 0, colorless: 0 }
    expect(getCardKeywordAbilitySummary(ninja, game.seats)?.ninjutsu?.manaCost).toEqual({ generic: 3, black: 1 })
    expect(activateKeywordAbility(game.seats, game.state, 1, 'ninja', 'ninjutsu', 'bears').ok).toBe(false)
    expect(game.seats[0].manaCounters.black).toBe(4)
    game.state.blockersFinalized = true
    game.state.blockers = [{ blockerId: 'wall', attackerId: 'bears' }]
    const blocked: any = activateKeywordAbility(game.seats, game.state, 1, 'ninja', 'ninjutsu', 'bears')
    expect(blocked.ok).toBe(false)
    game.state.blockers = []
    const response: any = activateKeywordAbility(game.seats, game.state, 1, 'ninja', 'ninjutsu', 'bears')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.state.attackers).toEqual([{ cardId: 'ninja', defenderSeatId: 2 }])
  })

  it('offers Commander ninjutsu from the command zone (Yuriko, the Tiger\'s Shadow)', () => {
    const game = table()
    const yuriko = game.copy("Yuriko, the Tiger's Shadow", 'yuriko')
    game.seats[0].commanderCard = yuriko
    game.seats[0].manaCounters = { white: 0, blue: 1, black: 1, red: 0, green: 0, colorless: 0 }
    expect(getCardKeywordAbilitySummary(yuriko, game.seats)?.commanderNinjutsu).toMatchObject({
      sourceZone: 'commander', manaCost: { blue: 1, black: 1 } })
    const response: any = activateKeywordAbility(game.seats, game.state, 1, 'yuriko', 'commanderNinjutsu', 'bears')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('yuriko')
    expect(game.state.attackers).toEqual([{ cardId: 'yuriko', defenderSeatId: 2 }])
  })
})
