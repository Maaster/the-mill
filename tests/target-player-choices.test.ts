import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardMap } from './support/game-fixtures'

// CR2: "target opponent may have you draw three cards. If the player doesn't,
// ..." (a targeted binary choice the target player makes), "until end of turn,
// target creature has base power 1 or base toughness 1" (you choose), and
// "target opponent chooses a creature they control. Other creatures they
// control can't block this turn".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Combustible Gearhulk', 'Terrapact Intimidator', 'Vhati il-Dal', 'Goblin War Cry',
    'Grizzly Bears', 'Hill Giant', 'Llanowar Elves', 'Island'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Hill Giant', `deck-${id}-1`, id), copy('Grizzly Bears', `deck-${id}-2`, id), copy('Island', `deck-${id}-3`, id),
      copy('Island', `deck-${id}-4`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seatId: number, name: string, id: string) => {
    const permanent = copy(name, id, seatId)
    seats[seatId - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const answer = (seatId: number, choice: Record<string, unknown>) => {
    expect(state.pendingKeywordChoice?.decision?.chooserSeatId).toBe(seatId)
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, choice)
    expect(response.ok, response.error).toBe(true)
  }
  // The enters trigger of `id`, aimed at the opponent, up to its first choice.
  const enters = (id: string) => {
    const event = { type: 'permanent-entered', cardId: id, seatId: 1 }
    expect(queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))).toBe(1)
    const view = triggerTargetView(state)
    if (view) {
      expect(view.candidateSeatIds).toEqual([2])
      answer(1, { value: '2' })
    }
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const option = (label: RegExp) => state.pendingKeywordChoice.decision.options.find((entry: any) => label.test(entry.label)).value
  return { seats, state, put, answer, enters, option }
}

describe('a targeted choice the target opponent makes', () => {
  it('draws three cards when the opponent has you draw (Combustible Gearhulk)', () => {
    const game = table()
    game.put(1, 'Combustible Gearhulk', 'gearhulk')
    game.enters('gearhulk')
    game.answer(2, { value: game.option(/draws three cards/) })
    expect(game.seats[0].handCards).toHaveLength(3)
    expect(game.seats[1].lifeTotal).toBe(20)
  })

  it('mills three and deals their total mana value to that player otherwise (Combustible Gearhulk)', () => {
    const game = table()
    game.put(1, 'Combustible Gearhulk', 'gearhulk')
    game.enters('gearhulk')
    game.answer(2, { value: game.option(/mills three cards/) })
    expect(game.seats[0].handCards).toHaveLength(0)
    // The top three: two Islands (0) and Grizzly Bears (2); Hill Giant stays.
    expect(game.seats[0].graveyardCards.map((card: any) => card.name).sort()).toEqual(['Grizzly Bears', 'Island', 'Island'])
    expect(game.seats[1].lifeTotal).toBe(18)
  })

  it('creates two Landers, or puts two +1/+1 counters on the creature (Terrapact Intimidator)', () => {
    const tokens = table()
    tokens.put(1, 'Terrapact Intimidator', 'terrapact')
    tokens.enters('terrapact')
    tokens.answer(2, { value: tokens.option(/creates two Lander tokens/) })
    expect(tokens.seats[0].battlefieldCards.filter((card: any) => card.isToken).map((card: any) => card.name)).toEqual(['Lander', 'Lander'])

    const counters = table()
    const terrapact = counters.put(1, 'Terrapact Intimidator', 'terrapact')
    counters.enters('terrapact')
    counters.answer(2, { value: counters.option(/two \+1\/\+1 counters/) })
    expect(terrapact.plusOneCounters).toBe(2)
    expect(counters.seats[0].battlefieldCards.filter((card: any) => card.isToken)).toHaveLength(0)
  })
})

describe('a targeted choice you make', () => {
  it('gives target creature base power 1 or base toughness 1 until end of turn (Vhati il-Dal)', () => {
    const game = table()
    game.put(1, 'Vhati il-Dal', 'vhati')
    const giant = game.put(2, 'Hill Giant', 'giant')
    const response: any = activateLandAbility(game.seats, game.state, 1, 'vhati', 0, 'giant')
    expect(response.ok, response.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    game.answer(1, { value: game.option(/base toughness 1/) })
    const derived = deriveCardCharacteristics(giant, game.state.continuousEffects, game.seats, game.state)
    expect([derived.power, derived.toughness]).toEqual([3, 1])
  })
})

describe('a choice the target opponent makes among their creatures', () => {
  it("leaves only the chosen creature able to block (Goblin War Cry)", () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'my-bears')
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    game.put(2, 'Llanowar Elves', 'elves')
    const spell = { ...structuredClone(cards.get('Goblin War Cry')), id: 'spell', ownerSeatId: 1 }
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), { targetSeatId: 2 })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.state.pendingKeywordChoice.decision.options.map((entry: any) => entry.id).sort()).toEqual(['bears', 'elves', 'giant'])
    game.answer(2, { cardIds: ['giant'] })
    const keywords = (id: string, seatId: number) => deriveCardCharacteristics(
      game.seats[seatId - 1].battlefieldCards.find((card: any) => card.id === id), game.state.continuousEffects, game.seats, game.state).keywords
    expect(keywords('giant', 2)).not.toContain("Can't block")
    expect(keywords('bears', 2)).toContain("Can't block")
    expect(keywords('elves', 2)).toContain("Can't block")
    expect(keywords('my-bears', 1)).not.toContain("Can't block")
  })
})
