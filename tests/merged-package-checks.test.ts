import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, performStateBasedActions, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { resolveLandcycling } from '../server/table/library-actions.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Merge checks (round 12): cards that convert only with two packages merged,
// so neither package's tests cover them.
// Too Greedily, Too Deep: graveyard-targets (a target creature card from any
// graveyard onto the battlefield under your control) with sub-targets-pumps
// (SU6: "that creature deals damage equal to its power to each other
// creature") and quantities-backup (QB3: its power as it is now).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Too Greedily, Too Deep', 'Hill Giant', 'Grizzly Bears', 'Serra Angel', 'Loyal Apprentice', 'Scapeshift', 'Sporocyst', 'Forest', 'Island'])
})

describe('Too Greedily, Too Deep (merged packages)', () => {
  it('returns an opponent\'s creature card under your control, which deals its power to each other creature', () => {
    const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[1].graveyardCards.push(copy('Hill Giant', 'their-giant', 2))
    seats[0].battlefieldCards.push(copy('Grizzly Bears', 'my-bears', 1))
    seats[1].battlefieldCards.push(copy('Serra Angel', 'their-angel', 2))
    const spell = copy('Too Greedily, Too Deep', 'spell', 1)
    seats[0].handCards.push(spell)
    const cast: any = castSpell(seats, state, 1, 'spell', getCardSpellDefinition(spell), { targetCardId: 'their-giant' },
      getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    performStateBasedActions(seats, state)
    // Hill Giant (3/3) is yours now; it dealt 3 to Grizzly Bears (dies) and Serra Angel (4/4, survives).
    expect(seats[0].battlefieldCards.map((card: any) => card.id)).toContain('their-giant')
    expect(seats[0].graveyardCards.map((card: any) => card.id)).toContain('my-bears')
    expect(seats[1].battlefieldCards.find((card: any) => card.id === 'their-angel')?.damageMarked).toBe(3)
    expect(seats[0].battlefieldCards.find((card: any) => card.id === 'their-giant')?.damageMarked ?? 0).toBe(0)
  })
})

// Loyal Apprentice (round 13): cast-permissions (PZ1: "if you control your
// commander", Lieutenant) with library-counters-tokens (LT2: "that token gains
// haste until end of turn").
describe('Loyal Apprentice (merged packages)', () => {
  it('creates a hasty Thopter at the beginning of combat only while you control your commander', () => {
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const game = (withCommander: boolean) => {
      const commander = copy('Hill Giant', 'commander')
      const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
        handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
        manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
      seats[0].commanderCard = commander
      seats[0].battlefieldCards.push(copy('Loyal Apprentice', 'apprentice'), ...(withCommander ? [commander] : []))
      const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'beginningOfCombat',
        activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
      const event = { type: 'beginning-of-combat', seatId: 1 }
      queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
      while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
      return seats[0].battlefieldCards.filter((card: any) => card.name === 'Thopter')
    }
    const [thopter] = game(true)
    expect(thopter).toBeDefined()
    expect(game(false)).toEqual([])
  })
})
// Scapeshift and Sporocyst (round 13): costs-statics-misc (MZ: "sacrifice any
// number of lands", the X paid for the spell) with library-counters-tokens
// (LT: a search for "up to that many" / "up to X" cards).
describe('Scapeshift and Sporocyst (merged packages)', () => {
  const setup = () => {
    const copy = (name: string, id: string) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId: 1,
      rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
    const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 40, occupied: true,
      handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
      manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
    const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
      activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
    seats[0].mainDeck.push(copy('Forest', 'deck-1'), copy('Forest', 'deck-2'), copy('Island', 'deck-3'), copy('Hill Giant', 'deck-4'))
    const resolve = () => {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
      queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
    }
    const find = (cardId: string) => expect(resolveLandcycling(seats[0], cardId, Math.random, false, state, seats).ok).toBe(true)
    const lands = () => seats[0].battlefieldCards.filter((card: any) => card.id.startsWith('deck-')).map((card: any) => card.id).sort()
    return { seats, state, copy, resolve, find, lands }
  }

  it('searches for as many lands as Scapeshift sacrificed', () => {
    const game = setup()
    game.seats[0].battlefieldCards.push(game.copy('Island', 'land-a'), game.copy('Island', 'land-b'), game.copy('Island', 'land-c'))
    const spell = game.copy('Scapeshift', 'scapeshift')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, 'scapeshift', getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['land-a', 'land-b'] })
    expect(answered.ok, answered.error).toBe(true)
    game.find('deck-1')
    game.find('deck-3')
    if (game.state.stack.length) game.resolve()
    expect(game.lands()).toEqual(['deck-1', 'deck-3'])
    expect(game.seats[0].pendingLandcycling ?? null).toBeNull()
  })

  it('searches for up to X basic lands as Sporocyst enters with X = 2', () => {
    const game = setup()
    const spell = game.copy('Sporocyst', 'sporocyst')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, 'sporocyst', getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, { xValue: 2 })
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    while (game.state.stack.length && !game.seats[0].pendingLandcycling) game.resolve()
    game.find('deck-1')
    game.find('deck-2')
    expect(game.lands()).toEqual(['deck-1', 'deck-2'])
    expect(game.seats[0].pendingLandcycling ?? null).toBeNull()
  })
})