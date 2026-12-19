import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZP4: single targeted graveyard card return/move effects.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['No One Left Behind', 'Vat Emergence', 'Xiahou Dun, the One-Eyed', 'Grizzly Bears',
    'Duress', 'Forest'])
})

// You (seat 1) and an opponent (seat 2), each with a Grizzly Bears, a Duress
// and a Forest in the graveyard.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [],
    graveyardCards: [copy('Grizzly Bears', `bears-${id}`, id), copy('Duress', `duress-${id}`, id), copy('Forest', `forest-${id}`, id)],
    exileCards: [], mainDeck: [copy('Forest', `deck-${id}`, id)],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const cast = (name: string, targetCardId: string) => {
    const spell = copy(name, `spell-${seats[0].handCards.length}`, 1)
    seats[0].handCards.push(spell)
    return castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), { targetCardId }, getBattlefieldTriggeredAbilities) as any
  }
  const ids = (seat: any, zone = 'battlefieldCards') => seat[zone].map((card: any) => card.id)
  return { seats, state, copy, resolve, cast, ids }
}

describe('one targeted graveyard card (ZP4)', () => {
  it('returns a creature card from your graveyard to the battlefield (No One Left Behind)', () => {
    const game = table()
    expect(game.cast('No One Left Behind', 'bears-2').ok).toBe(false)
    expect(game.cast('No One Left Behind', 'duress-1').ok).toBe(false)
    const response = game.cast('No One Left Behind', 'bears-1')
    expect(response.ok, response.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0])).toEqual(['bears-1'])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['duress-1', 'forest-1', 'spell-2'])
  })

  it("puts an opponent's creature card onto the battlefield under your control (Vat Emergence)", () => {
    const game = table()
    const response = game.cast('Vat Emergence', 'bears-2')
    expect(response.ok, response.error).toBe(true)
    while (game.state.stack.length > 0) {
      const resolved: any = resolveTopOfStack(game.seats, game.state)
      expect(resolved.ok, resolved.error).toBe(true)
      if (game.state.pendingKeywordChoice) break
    }
    expect(game.ids(game.seats[0])).toEqual(['bears-2'])
    expect(game.ids(game.seats[1], 'graveyardCards')).toEqual(['duress-2', 'forest-2'])
  })

  it('returns a black card to your hand only on your turn, before attackers (Xiahou Dun, the One-Eyed)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Xiahou Dun, the One-Eyed', 'xiahou', 1))
    expect(activateLandAbility(game.seats, game.state, 1, 'xiahou', 0, 'forest-1')).toMatchObject({ ok: false })
    expect(activateLandAbility(game.seats, game.state, 1, 'xiahou', 0, 'duress-2')).toMatchObject({ ok: false })
    game.state.step = 'declareBlockers'
    expect(activateLandAbility(game.seats, game.state, 1, 'xiahou', 0, 'duress-1')).toMatchObject({ ok: false })
    game.state.step = 'precombatMain'
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'xiahou', 0, 'duress-1')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[0], 'handCards')).toEqual(['duress-1'])
    expect(game.ids(game.seats[0], 'graveyardCards')).toEqual(['bears-1', 'forest-1', 'xiahou'])
  })
})
