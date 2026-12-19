import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ET4: "that player" / "its owner" after the main step moved the target (the
// owner recorded first), and "each other player sacrifices a creature".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Recoil', 'Oblation', 'Path of Peace', 'Shattergang Brothers', 'Grizzly Bears',
    'Hill Giant', 'Lightning Bolt', 'Ornithopter'])
})

function table(seatCount = 2) {
  const seats: any[] = Array.from({ length: seatCount }, (_, index) => index + 1).map((id) => ({ id, resumeToken: `seat-${id}`,
    lifeTotal: 20, occupied: true, handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const card = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const put = (seatId: number, name: string, id: string, ownerSeatId = seatId) => {
    const permanent = card(name, id, ownerSeatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Answer each open choice with the first offered card (or the given ones).
  const answerAll = (picks: Record<number, string[]> = {}) => {
    for (let guard = 0; state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(10)
      const decision = state.pendingKeywordChoice.decision
      const pick = picks[decision.chooserSeatId]?.shift() ?? decision.options?.[0]?.id ?? decision.options?.[0]?.value
      const result: any = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId,
        decision.type === 'chooseObjects' ? { cardIds: [pick] } : { value: pick })
      expect(result.ok, result.error).toBe(true)
    }
  }
  const resolveAll = (picks: Record<number, string[]> = {}) => {
    for (let guard = 0; state.stack.length > 0 || state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(20)
      if (state.pendingKeywordChoice) { answerAll(picks); continue }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targetCardId: string, picks: Record<number, string[]> = {}) => {
    const spell = card(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId },
      getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    resolveAll(picks)
  }
  const names = (cardsList: any[]) => cardsList.map((entry: any) => entry.id).sort()
  return { seats, state, card, put, cast, resolveAll, names }
}

describe("the target's owner after it moved", () => {
  it("returns the permanent to its owner's hand, then that player discards a card (Recoil)", () => {
    const game = table(3)
    // Seat 2 controls seat 3's Bears: seat 3 gets it back and discards.
    game.put(2, 'Grizzly Bears', 'stolen-bears', 3)
    game.seats[1].handCards.push(game.card('Lightning Bolt', 'p2-bolt', 2))
    game.seats[2].handCards.push(game.card('Hill Giant', 'p3-giant', 3))
    game.cast('Recoil', 'stolen-bears', { 3: ['p3-giant'] })
    expect(game.names(game.seats[2].graveyardCards)).toEqual(['p3-giant'])
    expect(game.names(game.seats[2].handCards)).toEqual(['stolen-bears'])
    expect(game.names(game.seats[1].handCards)).toEqual(['p2-bolt'])
  })

  it("has the owner shuffle it into their library and draw two cards (Oblation)", () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.seats[1].mainDeck.push(game.card('Ornithopter', 'top-1', 2), game.card('Ornithopter', 'top-2', 2))
    game.cast('Oblation', 'giant')
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    // The Giant was shuffled in before the two draws.
    expect(game.seats[1].handCards).toHaveLength(2)
    expect(game.seats[1].mainDeck).toHaveLength(1)
    expect(game.names([...game.seats[1].handCards, ...game.seats[1].mainDeck])).toEqual(['giant', 'top-1', 'top-2'])
    expect(game.seats[0].handCards).toHaveLength(0)
  })

  it("destroys the creature and its owner gains 4 life (Path of Peace)", () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    game.cast('Path of Peace', 'giant')
    expect(game.names(game.seats[1].graveyardCards)).toEqual(['giant'])
    expect(game.seats.map((seat: any) => seat.lifeTotal)).toEqual([20, 24])
  })
})

describe('each other player sacrifices', () => {
  it('has every other player sacrifice a creature, and not you (Shattergang Brothers)', () => {
    const game = table(3)
    game.put(1, 'Shattergang Brothers', 'brothers')
    game.put(1, 'Ornithopter', 'my-thopter')
    game.put(1, 'Grizzly Bears', 'my-bears')
    game.put(2, 'Grizzly Bears', 'p2-bears')
    game.put(3, 'Hill Giant', 'p3-giant')
    game.put(3, 'Grizzly Bears', 'p3-bears')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'brothers', 0, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, ['my-thopter'])
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll({ 3: ['p3-giant'] })
    expect(game.names(game.seats[0].battlefieldCards)).toEqual(['brothers', 'my-bears'])
    expect(game.seats[1].battlefieldCards).toHaveLength(0)
    expect(game.names(game.seats[2].battlefieldCards)).toEqual(['p3-bears'])
  })
})
