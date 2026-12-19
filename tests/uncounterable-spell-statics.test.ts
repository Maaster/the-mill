import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RL4: imported "Creature spells you control can't be countered" (Prowling
// Serpopard), "Creature spells can't be countered" (Gaea's Herald), "... with
// power 5 or greater" (Spellbreaker Behemoth) and "Instant and sorcery spells
// you control ..." (Sphinx of the Final Word): seat 1 casts a spell and seat 2
// answers with Counterspell.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Prowling Serpopard', "Gaea's Herald", 'Spellbreaker Behemoth',
    'Sphinx of the Final Word', 'Counterspell', 'Grizzly Bears', 'Craw Wurm', 'Opt'])
})

// Whether seat 1's spell survives seat 2's Counterspell.
function survives(spellName: string, seat1: string[], seat2: string[] = []) {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [copy('Opt', `library-${id}`, id)],
    manaCounters: { white: 0, blue: 10, black: 0, red: 0, green: 10, colorless: 10 } }))
  seat1.forEach((name, index) => seats[0].battlefieldCards.push(copy(name, `static-${index}`, 1)))
  seat2.forEach((name, index) => seats[1].battlefieldCards.push(copy(name, `their-static-${index}`, 2)))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 1, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [] }
  refreshBattlefieldRuleEffects(seats, state)
  const spell = copy(spellName, 'spell', 1)
  seats[0].handCards.push(spell)
  const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, [], {})
  expect(cast.ok, cast.error).toBe(true)
  const spellObject = state.stack.at(-1)
  const counterspell = copy('Counterspell', 'counterspell', 2)
  seats[1].handCards.push(counterspell)
  state.prioritySeatId = 2
  const answer: any = castSpell(seats, state, 2, counterspell.id, getCardSpellDefinition(counterspell),
    { stackObjectId: spellObject.id }, [], {})
  expect(answer.ok, answer.error).toBe(true)
  expect(resolveTopOfStack(seats, state).ok).toBe(true)
  return state.stack.some((item: any) => item.id === spellObject.id)
}

describe("statics that make spells uncounterable", () => {
  it("protects your creature spells only (Prowling Serpopard)", () => {
    expect(survives('Grizzly Bears', ['Prowling Serpopard'])).toBe(true)
    expect(survives('Grizzly Bears', [], ['Prowling Serpopard'])).toBe(false)
    expect(survives('Opt', ['Prowling Serpopard'])).toBe(false)
  })

  it("protects every player's creature spells (Gaea's Herald)", () => {
    expect(survives('Grizzly Bears', [], ["Gaea's Herald"])).toBe(true)
  })

  it('protects creature spells with power 5 or greater (Spellbreaker Behemoth)', () => {
    expect(survives('Craw Wurm', ['Spellbreaker Behemoth'])).toBe(true)
    expect(survives('Grizzly Bears', ['Spellbreaker Behemoth'])).toBe(false)
  })

  it('protects your instant and sorcery spells (Sphinx of the Final Word)', () => {
    expect(survives('Opt', ['Sphinx of the Final Word'])).toBe(true)
    expect(survives('Grizzly Bears', ['Sphinx of the Final Word'])).toBe(false)
  })
})
