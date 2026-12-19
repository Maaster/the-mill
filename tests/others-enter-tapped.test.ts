import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// "Artifacts, creatures, and lands your opponents control enter tapped" (ET1):
// an imported static with an object filter, applied however the permanent enters.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Kismet', 'Root Maze', 'Grizzly Bears', 'Ornithopter', 'Forest', 'Glorious Anthem'])
})

function table(sourceName: string) {
  const copy = (name: string, id: string, ownerSeatId: number) =>
    ({ ...structuredClone(cards.get(name)), id, ownerSeatId, rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy(sourceName, 'source', 1))
  refreshBattlefieldRuleEffects(seats, state)
  // A permanent spell cast and resolved by `seatId`.
  const castAndResolve = (seatId: number, name: string, id: string) => {
    const spell = copy(name, id, seatId)
    seats[seatId - 1].handCards.push(spell)
    Object.assign(state, { activeSeatId: seatId, prioritySeatId: seatId })
    const cast = castSpell(seats, state, seatId, id, getCardSpellDefinition(spell))
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(seats, state).ok).toBe(true)
    return seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id)
  }
  const playLand = (seatId: number, id: string) => {
    const land = copy('Forest', id, seatId)
    seats[seatId - 1].handCards.push(land)
    // A new turn for this player.
    Object.assign(state, { activeSeatId: seatId, prioritySeatId: seatId, landPlaysThisTurn: 0,
      landPlayUsedThisTurn: false, landPlayedSeatIdsThisTurn: [] })
    const played = playBasicLand(seats, state, seatId, id)
    expect(played.ok, played.error).toBe(true)
    return { played, land: seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id) }
  }
  return { seats, state, copy, castAndResolve, playLand }
}

describe('statics that make other permanents enter tapped', () => {
  it("taps opponents' creatures, artifacts and lands as they enter, not its controller's (Kismet)", () => {
    const game = table('Kismet')
    expect(game.castAndResolve(2, 'Grizzly Bears', 'their-bear').rotation).toBe(90)
    expect(game.castAndResolve(2, 'Ornithopter', 'their-thopter').rotation).toBe(90)
    const { played, land } = game.playLand(2, 'their-forest')
    expect(played.entersTapped).toBe(true)
    expect(land.rotation).toBe(90)
    expect(game.castAndResolve(1, 'Grizzly Bears', 'my-bear').rotation).toBe(0)
    expect(game.playLand(1, 'my-forest').land.rotation).toBe(0)
    // An enchantment isn't among the types it names.
    expect(game.castAndResolve(2, 'Glorious Anthem', 'their-anthem').rotation).toBe(0)
  })

  it('taps a permanent put onto the battlefield by an effect (Kismet)', () => {
    const game = table('Kismet')
    const token = game.copy('Grizzly Bears', 'their-token', 2)
    game.seats[1].battlefieldCards.push(token)
    const event: any = { type: 'permanent-entered', cardId: token.id, seatId: 2 }
    getBattlefieldTriggeredAbilities(game.seats, [event], game.state)
    expect(token.rotation).toBe(90)
    expect(event.enteredTapped).toBe(true)
  })

  it('does not apply to a permanent entering at the same time as the source (Kismet)', () => {
    const game = table('Grizzly Bears')
    const kismet = game.copy('Kismet', 'kismet', 1)
    const bear = game.copy('Grizzly Bears', 'their-bear', 2)
    game.seats[0].battlefieldCards.push(kismet)
    game.seats[1].battlefieldCards.push(bear)
    refreshBattlefieldRuleEffects(game.seats, game.state)
    getBattlefieldTriggeredAbilities(game.seats, [{ type: 'permanent-entered', cardId: 'kismet', seatId: 1 },
      { type: 'permanent-entered', cardId: 'their-bear', seatId: 2 }], game.state)
    expect(bear.rotation).toBe(0)
  })

  it("taps everyone's artifacts and lands, not creatures (Root Maze)", () => {
    const game = table('Root Maze')
    expect(game.playLand(1, 'my-forest').land.rotation).toBe(90)
    expect(game.castAndResolve(1, 'Ornithopter', 'my-thopter').rotation).toBe(90)
    expect(game.castAndResolve(2, 'Grizzly Bears', 'their-bear').rotation).toBe(0)
  })
})
