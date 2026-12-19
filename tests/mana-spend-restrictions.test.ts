import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// SN3: imported mana abilities whose mana may be spent only on some spells or
// abilities ("Spend this mana only to cast a creature spell").
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Humble Naturalist', 'Vodalian Arcanist', 'Vedalken Engineer', 'Grizzly Bears',
    'Divination', 'Sol Ring', 'Manamorphose'])
})

const EMPTY = { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 }
const withColor = (color: string): any[] => [...Array(11).fill(undefined), color]

function table(source: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [copy('Grizzly Bears', `deck-${id}`, id)],
    manaCounters: { ...EMPTY } }))
  seats[0].battlefieldCards.push(copy(source, 'source'))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const tap = (color?: string) => {
    const response: any = activateLandAbility(seats, state, 1, 'source', 0, ...(color ? withColor(color) : []))
    expect(response.ok, response.error).toBe(true)
    while (state.stack.length) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, choices: any = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities, choices) as any
  }
  return { seats, state, copy, tap, cast }
}

describe('mana spend restrictions', () => {
  it('spends Humble Naturalist\'s mana on a creature spell, not on an instant', () => {
    const game = table('Humble Naturalist')
    game.tap('green')
    expect(game.seats[0].restrictedManaCounters['creature-spell'].green).toBe(1)
    // Divination ({2}{U}) can't use it.
    game.seats[0].manaCounters = { ...EMPTY, blue: 1, colorless: 1 }
    expect(game.cast('Divination').ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY, colorless: 1 }
    const bears = game.cast('Grizzly Bears')
    expect(bears.ok, bears.error).toBe(true)
    expect(game.seats[0].restrictedManaCounters['creature-spell'].green).toBe(0)
  })

  it('spends Vodalian Arcanist\'s mana on an instant or sorcery, not on a creature spell', () => {
    const game = table('Vodalian Arcanist')
    game.tap()
    expect(game.seats[0].restrictedManaCounters['instant-or-sorcery'].colorless).toBe(1)
    game.seats[0].manaCounters = { ...EMPTY, green: 1 }
    expect(game.cast('Grizzly Bears').ok).toBe(false)
    game.seats[0].manaCounters = { ...EMPTY, blue: 1, colorless: 1 }
    const divination = game.cast('Divination')
    expect(divination.ok, divination.error).toBe(true)
    expect(game.seats[0].restrictedManaCounters['instant-or-sorcery'].colorless).toBe(0)
  })

  it('spends Vedalken Engineer\'s mana on an artifact spell, not on a creature spell', () => {
    const game = table('Vedalken Engineer')
    game.tap('green')
    expect(game.seats[0].restrictedManaCounters.artifact.green).toBe(2)
    game.seats[0].manaCounters = { ...EMPTY }
    expect(game.cast('Grizzly Bears').ok).toBe(false)
    const ring = game.cast('Sol Ring')
    expect(ring.ok, ring.error).toBe(true)
    expect(game.seats[0].restrictedManaCounters.artifact.green).toBe(1)
  })

  it('adds two mana in any combination of colors, then draws (Manamorphose)', () => {
    const game = table('Grizzly Bears')
    game.seats[0].manaCounters = { ...EMPTY, red: 1, colorless: 1 }
    const cast = game.cast('Manamorphose', { hybridManaPayments: ['red'] })
    expect(cast.ok, cast.error).toBe(true)
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    for (const color of ['U', 'B']) {
      expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption', chooserSeatId: 1 })
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: color })
      expect(answered.ok, answered.error).toBe(true)
    }
    expect(game.seats[0].manaCounters).toMatchObject({ blue: 1, black: 1, red: 0, colorless: 0 })
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['deck-1'])
  })
})
