import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// DB1: "<it> loses <keyword> until end of turn" as a step.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Soul Sear', 'Vertigo', 'Darksteel Myr', 'Serra Angel'])
})

// Seat 1 casts `spell` on seat 2's `creature`.
function castOn(spell: string, creature: string) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[1].battlefieldCards.push(copy(creature, 'creature', 2))
  const card = copy(spell, 'spell', 1)
  seats[0].handCards.push(card)
  const cast: any = castSpell(seats, state, 1, card.id, getCardSpellDefinition(card), { targetCardId: 'creature' },
    getBattlefieldTriggeredAbilities, {})
  expect(cast.ok, cast.error).toBe(true)
  while (state.stack.length) expect(resolveTopOfStack(seats, state).ok).toBe(true)
  const permanent = seats[1].battlefieldCards.find((entry: any) => entry.id === 'creature')
  return { died: seats[1].graveyardCards.some((entry: any) => entry.id === 'creature'),
    keywords: permanent ? deriveCardCharacteristics(permanent, state.continuousEffects, seats, state).keywords : null }
}

describe('losing a keyword until end of turn', () => {
  it('an indestructible creature that loses indestructible dies to the damage (Soul Sear on Darksteel Myr)', () => {
    expect(castOn('Soul Sear', 'Darksteel Myr').died).toBe(true)
  })

  it('a flying creature that survives the damage loses flying (Vertigo on Serra Angel)', () => {
    const { died, keywords } = castOn('Vertigo', 'Serra Angel')
    expect(died).toBe(false)
    expect(keywords).not.toContain('Flying')
    expect(keywords).toContain('Vigilance')
  })
})
