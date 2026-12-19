import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// CQ5: "you may mill N cards" (Mineshaft Spider, Lasyd Prowler, Summon Undead).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Mineshaft Spider', 'Lasyd Prowler', 'Summon Undead', 'Grizzly Bears', 'Forest', 'Island'])
})

function table(library: string[]) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: library.map((name, index) => copy(name, `library-${id}-${index}`, id)).reverse(),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
  }
  const enter = (name: string, id: string) => {
    seats[0].battlefieldCards.push(copy(name, id))
    const events = [{ type: 'permanent-entered', cardId: id, seatId: 1 }]
    expect(queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))).toBe(1)
    resolve()
  }
  const answer = (value: string) => {
    expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'yesNo', chooserSeatId: 1 })
    const response: any = resolvePendingKeywordChoice(seats, state, 1, { value })
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (list: any[]) => list.map((card) => card.id)
  return { seats, state, copy, enter, answer, resolve, ids }
}

describe('you may mill', () => {
  it('mills two only if you choose to (Mineshaft Spider)', () => {
    const yes = table(['Forest', 'Island', 'Grizzly Bears'])
    yes.enter('Mineshaft Spider', 'spider')
    yes.answer('yes')
    expect(yes.ids(yes.seats[0].graveyardCards)).toEqual(['library-1-0', 'library-1-1'])
    const no = table(['Forest', 'Island', 'Grizzly Bears'])
    no.enter('Mineshaft Spider', 'spider')
    no.answer('no')
    expect(no.seats[0].graveyardCards).toEqual([])
    expect(no.seats[0].mainDeck).toHaveLength(3)
  })

  it('mills as many cards as lands you control (Lasyd Prowler)', () => {
    const game = table(['Forest', 'Island', 'Grizzly Bears', 'Forest'])
    game.seats[0].battlefieldCards.push(game.copy('Forest', 'land-1'), game.copy('Forest', 'land-2'), game.copy('Forest', 'land-3'))
    game.enter('Lasyd Prowler', 'prowler')
    expect(game.state.pendingKeywordChoice.decision.prompt).toContain('3')
    game.answer('yes')
    expect(game.seats[0].graveyardCards).toHaveLength(3)
    expect(game.ids(game.seats[0].mainDeck)).toEqual(['library-1-3'])
  })

  it('returns a creature card even when you decline to mill (Summon Undead)', () => {
    const game = table(['Grizzly Bears', 'Forest', 'Island'])
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'bears'))
    const spell = game.copy('Summon Undead', 'spell')
    game.seats[0].handCards.push(spell)
    const cast: any = castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    game.answer('no')
    // The only creature card in the graveyard returns without a further choice.
    expect(game.state.pendingKeywordChoice ?? null).toBeNull()
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['bears'])
    expect(game.seats[0].mainDeck).toHaveLength(3)
  })
})
