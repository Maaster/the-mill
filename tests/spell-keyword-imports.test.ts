import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap, loadCommanderCardProfiles } from './support/game-fixtures'

// KT2: imported spells with Assist (702.132), Gravestorm (702.69), Ripple N
// (702.60), Epic (702.50), Paradigm and Demonstrate (702.144).
const NAMES = ['Bring Down', 'Ominous Harvest', 'Surging Flame', 'Endless Swarm', 'Germination Practicum',
  'Excavation Technique', 'Grizzly Bears', 'Craw Wurm', 'Ornithopter', 'Island']
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(NAMES)
  // The full profiles carry the catalog keyword values (Ripple 4).
  for (const profile of await loadCommanderCardProfiles(['Surging Flame'])) {
    cards.get(profile.name).keywordValues = profile.keywordValues
  }
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4, 5].map((index) => copy('Island', `deck-${id}-${index}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (card: any, targets: Record<string, unknown> = {}, options: Record<string, unknown> = {}) => {
    const hand = seats[card.ownerSeatId - 1].handCards
    if (!hand.includes(card)) hand.push(card)
    return castSpell(seats, state, card.ownerSeatId, card.id, getCardSpellDefinition(card), targets,
      getBattlefieldTriggeredAbilities, options) as any
  }
  const answer = (seatId: number, response: Record<string, unknown>) => {
    const result: any = resolvePendingKeywordChoice(seats, state, seatId, response)
    expect(result.ok, result.error).toBe(true)
  }
  const game = { seats, state, copy, cast, answer }
  return game
}

describe('imported spell keywords', () => {
  it('lets an opponent pay part of the generic cost with Assist (Bring Down)', () => {
    const game = table()
    const wurm = game.copy('Craw Wurm', 'wurm', 2)
    game.seats[1].battlefieldCards.push(wurm)
    game.seats[0].manaCounters.white = 1
    game.seats[1].manaCounters.colorless = 3
    const bringDown = game.copy('Bring Down', 'bring-down')
    // No more than the generic cost can be assisted.
    const tooMuch = game.cast(bringDown, { targetCardId: 'wurm' }, { assistPayments: [{ seatId: 2, amount: 4 }] })
    expect(tooMuch.ok).toBe(false)
    game.seats[0].handCards = []
    const response = game.cast(bringDown, { targetCardId: 'wurm' }, { assistPayments: [{ seatId: 2, amount: 3 }] })
    expect(response.ok, response.error).toBe(true)
    expect(game.seats[0].manaCounters.white).toBe(0)
    expect(game.seats[1].manaCounters.colorless).toBe(0)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
  })

  it('copies a Gravestorm spell for each permanent put into a graveyard this turn (Ominous Harvest)', () => {
    const game = table()
    game.state.permanentsDiedThisTurn = 2
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 1, red: 0, green: 0, colorless: 2 }
    const response = game.cast(game.copy('Ominous Harvest', 'harvest'), { targetSeatId: 2 })
    expect(response.ok, response.error).toBe(true)
    // The Gravestorm trigger makes two copies, each targeting the opponent again.
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    while (game.state.pendingKeywordChoice) game.answer(1, { value: 'no' })
    expect(game.state.stack.filter((item: any) => item.spellCopy)).toHaveLength(2)
    // ED4: each copy may take new targets (702.69a); both keep the opponent.
    while (game.state.stack.length) {
      if (game.state.pendingKeywordChoice) game.answer(1, { value: 'keep' })
      else expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    }
    expect(game.seats[1].lifeTotal).toBe(17)
    expect(game.seats[1].handCards).toHaveLength(3)
  })

  it('casts a Ripple match from the top four cards for free, or reveals nothing (Surging Flame)', () => {
    const game = table()
    const flame = game.copy('Surging Flame', 'flame')
    game.seats[0].mainDeck.push(game.copy('Surging Flame', 'flame-2'))
    game.seats[0].manaCounters.red = 2
    expect(game.cast(flame, { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    game.answer(1, { value: 'yes' })
    expect(game.seats[0].pendingCascade).toMatchObject({ card: { id: 'flame-2' }, keywordRipple: true, exiledCount: 4 })
    const free = castSpell(game.seats, game.state, 1, 'flame-2', getCardSpellDefinition(game.seats[0].pendingCascade.card),
      { targetSeatId: 2 }, getBattlefieldTriggeredAbilities, { sourceZone: 'cascade' }) as any
    expect(free.ok, free.error).toBe(true)
    expect(game.seats[0].manaCounters.red).toBe(0)
    while (game.state.stack.length) {
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      while (game.state.pendingKeywordChoice) game.answer(1, { value: 'no' })
    }
    expect(game.seats[1].lifeTotal).toBe(16)
    // The three other revealed cards went to the bottom.
    expect(game.seats[0].mainDeck).toHaveLength(5)
    expect(game.seats[0].mainDeck.slice(0, 3).every((card: any) => card.name === 'Island')).toBe(true)

    const declined = table()
    declined.seats[0].mainDeck.push(declined.copy('Surging Flame', 'flame-3'))
    declined.seats[0].manaCounters.red = 2
    expect(declined.cast(declined.copy('Surging Flame', 'flame-4'), { targetSeatId: 2 }).ok).toBe(true)
    expect(resolveTopOfStack(declined.seats, declined.state).ok).toBe(true)
    declined.answer(1, { value: 'no' })
    expect(declined.seats[0].pendingCascade ?? null).toBeNull()
    expect(declined.seats[0].mainDeck.at(-1).id).toBe('flame-3')
  })

  it('locks spellcasting after Epic resolves and copies it each upkeep (Endless Swarm)', () => {
    const game = table()
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 3, colorless: 5 }
    game.seats[0].handCards.push(game.copy('Grizzly Bears', 'bears-in-hand'))
    expect(game.cast(game.copy('Endless Swarm', 'swarm')).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    // One card in hand: one Snake.
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Snake')).toHaveLength(1)
    expect(game.state.epicLockedSeatIds).toContain(1)
    game.seats[0].manaCounters.green = 2
    expect(game.cast(game.seats[0].handCards[0]).ok).toBe(false)
    const upkeep: any = advanceCombatStep(game.seats, { ...game.state, step: 'untap', turnNumber: 3 })
    expect(upkeep.turnState.stack?.[0]).toMatchObject({ spellCopy: true, epicCopy: true })
    expect(resolveTopOfStack(game.seats, upkeep.turnState).ok).toBe(true)
    expect(game.seats[0].battlefieldCards.filter((card: any) => card.name === 'Snake')).toHaveLength(2)
  })

  it('exiles a resolved Paradigm spell and records it (Germination Practicum)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[0].manaCounters = { white: 0, blue: 0, black: 0, red: 0, green: 2, colorless: 3 }
    expect(game.cast(game.copy('Germination Practicum', 'practicum')).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].battlefieldCards[0].plusOneCounters).toBe(2)
    expect(game.seats[0].exileCards.map((card: any) => card.id)).toContain('practicum')
    expect(game.seats[0].graveyardCards).toHaveLength(0)
    expect(game.state.paradigmSpells).toHaveLength(1)
  })

  it('copies a Demonstrate spell for its caster and an opponent (Excavation Technique)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Ornithopter', 'thopter', 2))
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'))
    game.seats[1].battlefieldCards.push(game.copy('Craw Wurm', 'wurm', 2))
    game.seats[0].manaCounters = { white: 1, blue: 0, black: 0, red: 0, green: 0, colorless: 3 }
    expect(game.cast(game.copy('Excavation Technique', 'technique'), { targetCardId: 'thopter' }).ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    game.answer(1, { value: 'yes' })
    expect(game.state.stack.map((item: any) => item.controllerSeatId)).toEqual([1, 1, 2])
    // Each copy may choose a new target as it resolves (702.144a).
    while (game.state.stack.length) {
      expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
      while (game.state.pendingKeywordChoice) {
        const pending = game.state.pendingKeywordChoice
        expect(pending.decision).toMatchObject({ type: 'chooseOption', prompt: expect.stringMatching(/^Choose a new target/) })
        // The opponent's copy (on top) takes the Bears; the caster's copy the Wurm.
        game.answer(pending.decision.chooserSeatId, { value: pending.decision.chooserSeatId === 2 ? 'bears' : 'wurm' })
      }
    }
    // Every nonland permanent was destroyed by one of the three spells; each controller made two Treasures per spell.
    const names = (seat: any) => seat.battlefieldCards.map((card: any) => card.name).sort()
    expect(names(game.seats[0]).filter((name: string) => name !== 'Treasure')).toEqual([])
    expect(names(game.seats[1]).filter((name: string) => name !== 'Treasure')).toEqual([])
    expect(names(game.seats[0]).filter((name: string) => name === 'Treasure')).toHaveLength(2)
    expect(names(game.seats[1]).filter((name: string) => name === 'Treasure')).toHaveLength(4)
  })
})
