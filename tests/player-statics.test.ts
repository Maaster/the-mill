import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getCardSpellDefinition, getMaximumHandSize } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { playBasicLand } from '../server/rules-mana.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { isLegalTarget } from '../server/rules-targeting.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// Static abilities that affect players (PS1).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Aegis of the Gods', 'Ivory Mask', 'Giant Cindermaw', 'Exploration',
    'Thought Nibbler', 'Gnat Miser', 'Spellbook', 'Lightning Bolt', 'Revitalize', 'Forest', 'Thranduil\'s Company',
    'Llanowar Elves'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: Array.from({ length: 5 }, (_, index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const cast = (seatId: number, name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}-${seatId}`, seatId)
    seats[seatId - 1].handCards.push(spell)
    Object.assign(state, { activeSeatId: seatId, prioritySeatId: seatId })
    return castSpell(seats, state, seatId, spell.id, getCardSpellDefinition(spell), targets)
  }
  return { seats, state, copy, cast }
}

describe('static abilities that affect players', () => {
  it('stops opponents, not you, from targeting you (Aegis of the Gods)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Aegis of the Gods', 'aegis'))
    expect(game.cast(2, 'Lightning Bolt', { targetSeatId: 1 }).ok).toBe(false)
    expect(isLegalTarget(game.seats, game.state, { seatId: 1 }, 1)).toBe(true)
    expect(isLegalTarget(game.seats, game.state, { seatId: 1 }, 2)).toBe(false)
  })

  it('stops everyone, you included, from targeting you (Ivory Mask)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Ivory Mask', 'mask'))
    expect(isLegalTarget(game.seats, game.state, { seatId: 1 }, 1)).toBe(false)
    expect(isLegalTarget(game.seats, game.state, { seatId: 1 }, 2)).toBe(false)
    expect(isLegalTarget(game.seats, game.state, { seatId: 2 }, 1)).toBe(true)
  })

  it('stops life gain for every player while it is on the battlefield (Giant Cindermaw)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Giant Cindermaw', 'cindermaw', 2))
    expect(game.cast(1, 'Revitalize').ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(20)
    game.seats[1].battlefieldCards = []
    expect(game.cast(1, 'Revitalize').ok).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[0].lifeTotal).toBe(23)
  })

  it('lets you play an additional land each turn (Exploration)', () => {
    const game = table()
    game.seats[0].handCards.push(game.copy('Forest', 'land-1'), game.copy('Forest', 'land-2'), game.copy('Forest', 'land-3'))
    expect(playBasicLand(game.seats, game.state, 1, 'land-1').ok).toBe(true)
    expect(playBasicLand(game.seats, game.state, 1, 'land-2').ok).toBe(false)
    game.seats[0].battlefieldCards.push(game.copy('Exploration', 'exploration'))
    expect(playBasicLand(game.seats, game.state, 1, 'land-2').ok).toBe(true)
    expect(playBasicLand(game.seats, game.state, 1, 'land-3').ok).toBe(false)
  })

  it('applies its land play only while its condition holds (Thranduil\'s Company)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Thranduil\'s Company', 'company'))
    game.seats[0].handCards.push(game.copy('Forest', 'land-1'), game.copy('Forest', 'land-2'))
    expect(playBasicLand(game.seats, game.state, 1, 'land-1').ok).toBe(true)
    expect(playBasicLand(game.seats, game.state, 1, 'land-2').ok).toBe(false)
    game.seats[0].battlefieldCards.push(game.copy('Llanowar Elves', 'elf'))
    expect(playBasicLand(game.seats, game.state, 1, 'land-2').ok).toBe(true)
  })

  it('changes and removes maximum hand sizes (Thought Nibbler, Gnat Miser, Spellbook)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Thought Nibbler', 'nibbler'))
    game.seats[1].battlefieldCards.push(game.copy('Gnat Miser', 'miser', 2))
    // Yours is reduced by two; the opponent's Gnat Miser reduces yours by one more.
    expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(4)
    expect(getMaximumHandSize(game.seats, 2, game.state)).toBe(7)
    game.seats[0].battlefieldCards.push(game.copy('Spellbook', 'spellbook'))
    expect(getMaximumHandSize(game.seats, 1, game.state)).toBe(Infinity)
  })
})
