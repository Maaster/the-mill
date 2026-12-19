import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CQ4: "choose a card name" and cards "with the chosen name" (Demonic
// Consultation, Foreshadow, Petra Sphinx).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Demonic Consultation', 'Foreshadow', 'Petra Sphinx', 'Grizzly Bears', 'Lightning Bolt',
    'Island', 'Swamp', 'Forest'])
})

function table(library: string[]) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    // Listed top first.
    mainDeck: library.map((name, index) => copy(name, `library-${id}-${index}`, id)).reverse(),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, 'spell')
    seats[0].handCards.push(spell)
    const result: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const name = (seatId: number, value: string) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseName', chooserSeatId: seatId, nameKind: 'cardName' })
    const response: any = resolvePendingKeywordChoice(seats, state, seatId, { value })
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (list: any[]) => list.map((card) => card.id)
  return { seats, state, copy, resolve, cast, name, ids }
}

describe('choosing a card name', () => {
  it('exiles six, then reveals until the named card and puts it into your hand (Demonic Consultation)', () => {
    const game = table(['Island', 'Island', 'Island', 'Island', 'Island', 'Island', 'Swamp', 'Grizzly Bears', 'Forest', 'Grizzly Bears'])
    game.cast('Demonic Consultation')
    game.name(1, 'grizzly bears')
    // The six Islands are exiled first; the Swamp is revealed and exiled; the first Bears found goes to hand.
    expect(game.ids(game.seats[0].handCards)).toEqual(['library-1-7'])
    expect(game.ids(game.seats[0].exileCards).sort()).toEqual(['library-1-0', 'library-1-1', 'library-1-2', 'library-1-3',
      'library-1-4', 'library-1-5', 'library-1-6'])
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-1-9', 'library-1-8'])
  })

  it('draws when the milled card has the chosen name (Foreshadow)', () => {
    const hit = table(['Lightning Bolt', 'Island'])
    hit.cast('Foreshadow', { targetSeatId: 2 })
    hit.name(1, 'Lightning Bolt')
    expect(hit.ids(hit.seats[1].graveyardCards)).toEqual(['library-2-0'])
    expect(hit.ids(hit.seats[0].handCards)).toEqual(['library-1-0'])
    const miss = table(['Lightning Bolt', 'Island'])
    miss.cast('Foreshadow', { targetSeatId: 2 })
    miss.name(1, 'Island')
    expect(miss.seats[0].handCards).toEqual([])
  })

  it('has the target player name a card and take it or bin it (Petra Sphinx)', () => {
    const game = table(['Lightning Bolt', 'Island', 'Swamp'])
    game.seats[0].battlefieldCards.push(game.copy('Petra Sphinx', 'sphinx'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'sphinx', 0, undefined, undefined, 2)
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    // The target player names the card, not the Sphinx's controller.
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'Lightning Bolt' }).ok).toBe(false)
    game.name(2, 'Lightning Bolt')
    expect(game.ids(game.seats[1].handCards)).toEqual(['library-2-0'])
    game.seats[0].battlefieldCards[0].rotation = 0
    game.state.stack = []
    const again: any = activateLandAbility(game.seats, game.state, 1, 'sphinx', 0, undefined, undefined, 2)
    expect(again.ok, again.error).toBe(true)
    game.resolve()
    game.name(2, 'Lightning Bolt')
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['library-2-1'])
  })
})
