import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// FL3: "You may cast <spells> as though they had flash" (and "any player may"),
// from a permanent on the battlefield, with an "as long as" condition.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Shimmer Myr', 'Yeva, Nature\'s Herald', 'Quicksilver, Speedster', 'Vernal Equinox',
    'Ornithopter', 'Grizzly Bears', 'Hill Giant'])
})

// It is seat 2's turn; seat 1 controls `permanent` (or seat 2 does) and tries to cast `name`.
function castOnTheirTurn(permanent: string, name: string, { owner = 1, tapped = false } = {}) {
  const copy = (cardName: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(cardName)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const source = copy(permanent, 'source', owner)
  if (tapped) source.rotation = 90
  seats[owner - 1].battlefieldCards.push(source)
  const spell = copy(name, 'spell', 1)
  seats[0].handCards.push(spell)
  const cast: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, {})
  return cast.ok ? true : cast.error
}

const SORCERY_SPEED = 'Sorcery-speed spells require your main phase and an empty stack.'

describe('casting spells as though they had flash', () => {
  it('casts an artifact spell on an opponent\'s turn, but not a creature spell (Shimmer Myr)', () => {
    expect(castOnTheirTurn('Shimmer Myr', 'Ornithopter')).toBe(true)
    expect(castOnTheirTurn('Shimmer Myr', 'Grizzly Bears')).toBe(SORCERY_SPEED)
  })

  it('casts only green creature spells (Yeva, Nature\'s Herald)', () => {
    expect(castOnTheirTurn('Yeva, Nature\'s Herald', 'Grizzly Bears')).toBe(true)
    expect(castOnTheirTurn('Yeva, Nature\'s Herald', 'Hill Giant')).toBe(SORCERY_SPEED)
  })

  it('applies only as long as the source is tapped (Quicksilver, Speedster)', () => {
    expect(castOnTheirTurn('Quicksilver, Speedster', 'Hill Giant')).toBe(SORCERY_SPEED)
    expect(castOnTheirTurn('Quicksilver, Speedster', 'Hill Giant', { tapped: true })).toBe(true)
  })

  it('lets any player cast creature spells, including the opponent of its controller (Vernal Equinox)', () => {
    expect(castOnTheirTurn('Vernal Equinox', 'Hill Giant', { owner: 2 })).toBe(true)
    expect(castOnTheirTurn('Vernal Equinox', 'Hill Giant')).toBe(true)
  })
})
