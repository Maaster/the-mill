import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// PN2: "put a <kind> counter on a creature you control": the creature is
// chosen as the spell resolves, not targeted.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Blood Curdle', 'Humiliate', 'Grizzly Bears', 'Hill Giant', 'Craw Wurm', 'Forest',
    'Lightning Bolt'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string, zone = 'battlefieldCards') => seats[seat - 1][zone].push(copy(name, id, seat))
  // Cast from seat 1's hand and resolve, answering each choice with `pick` (card ids) or the first options.
  const cast = (name: string, targets: object, pick: Record<string, string[]> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    let result: any = resolveTopOfStack(seats, state)
    const prompts: string[] = []
    while (state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      const decision = choice.decision ?? choice
      const options = decision.options ?? []
      prompts.push(decision.prompt)
      const chosen = Object.entries(pick).find(([prompt]) => decision.prompt.includes(prompt))?.[1]
      result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId ?? choice.chooserSeatId,
        { cardIds: chosen ?? options.slice(0, decision.min ?? 1).map((option: any) => option.id) })
      expect(result.ok, result.error).toBe(true)
    }
    expect(result.ok, result.error).toBe(true)
    return prompts
  }
  const permanent = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((entry: any) => entry.id === id)
  return { seats, state, put, cast, permanent }
}

describe('counters on a chosen creature', () => {
  it('destroys the target and puts a menace counter on the creature you choose (Blood Curdle)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(1, 'Hill Giant', 'giant')
    game.put(2, 'Craw Wurm', 'wurm')
    const prompts = game.cast('Blood Curdle', { targetCardId: 'wurm' }, { 'choose where to put the counters': ['giant'] })
    expect(prompts).toEqual(['Blood Curdle: choose where to put the counters.'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['wurm'])
    expect(game.permanent('giant').menaceCounters).toBe(1)
    expect(deriveCardCharacteristics(game.permanent('giant'), game.state.continuousEffects, game.seats, game.state).keywords).toContain('Menace')
    expect(game.permanent('bears').menaceCounters ?? 0).toBe(0)
  })

  it('does nothing more when you control no creature (Blood Curdle)', () => {
    const game = table()
    game.put(2, 'Craw Wurm', 'wurm')
    expect(game.cast('Blood Curdle', { targetCardId: 'wurm' })).toEqual([])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['wurm'])
  })

  it('puts the +1/+1 counter on your only creature without asking (Humiliate)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Lightning Bolt', 'bolt', 'handCards')
    game.put(2, 'Forest', 'forest', 'handCards')
    game.cast('Humiliate', { targetSeatId: 2 })
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bolt'])
    expect(game.seats[1].handCards.map((card: any) => card.id)).toEqual(['forest'])
    expect(game.permanent('bears').plusOneCounters).toBe(1)
  })
})
