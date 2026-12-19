import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CJ1: "Clash with an opponent. If you win, ..." (701.30) on a real catalog card.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Weed Strangle', 'Hill Giant', 'Island', 'Grizzly Bears'])
})

// Seat 1 casts Weed Strangle on seat 2's Hill Giant (3/3). The top cards of the
// libraries decide the clash; `bottom` says where seat 1 puts its revealed card.
function weedStrangle(myTop: string, theirTop: string, bottom = false) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Island', `deck-${id}`, id), copy(id === 1 ? myTop : theirTop, `top-${id}`, id)],
    manaCounters: { white: 0, blue: 0, black: 5, red: 0, green: 0, colorless: 0 } }))
  seats[1].battlefieldCards.push(copy('Hill Giant', 'giant', 2))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const spell = copy('Weed Strangle', 'strangle', 1)
  seats[0].handCards.push(spell)
  const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId: 'giant' },
    getBattlefieldTriggeredAbilities, {})
  expect(cast.ok, cast.error).toBe(true)
  const prompts: string[] = []
  for (let guard = 0; guard < 20 && (state.stack.length || state.pendingKeywordChoice); guard += 1) {
    const choice = state.pendingKeywordChoice
    if (choice) {
      const values = (choice.decision?.options ?? []).map((option: any) => String(option.value ?? option.seatId ?? option.id))
      prompts.push(`${choice.chooserSeatId}:${values.join('/')}`)
      const value = values.includes('bottom') ? (bottom && choice.chooserSeatId === 1 ? 'bottom' : 'top') : values[0]
      const answered: any = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId,
        /^\d+$/.test(value) ? { seatId: Number(value) } : { value })
      expect(answered.ok, answered.error).toBe(true)
      continue
    }
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  return { seats, prompts }
}

describe('Clash (CJ1)', () => {
  it('Weed Strangle: destroys the creature; a won clash gains life equal to its toughness', () => {
    const { seats, prompts } = weedStrangle('Hill Giant', 'Island')
    expect(seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['giant'])
    expect(seats[0].lifeTotal).toBe(23)
    // Each clashing player chose where their revealed card goes.
    expect(prompts.filter((prompt) => prompt.endsWith('top/bottom')).map((prompt) => prompt.split(':')[0])).toEqual(['1', '2'])
    expect(seats[0].mainDeck.at(-1).id).toBe('top-1')
  })

  it('a lost or tied clash gains nothing, and a card put on the bottom goes there', () => {
    const lost = weedStrangle('Island', 'Hill Giant', true)
    expect(lost.seats[0].lifeTotal).toBe(20)
    expect(lost.seats[0].mainDeck[0].id).toBe('top-1')
    const tied = weedStrangle('Grizzly Bears', 'Grizzly Bears')
    expect(tied.seats[0].lifeTotal).toBe(20)
  })
})
