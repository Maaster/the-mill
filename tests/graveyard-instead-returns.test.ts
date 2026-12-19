import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GM1: "return target creature card from your graveyard to your hand. If
// <condition>, return that card to the battlefield instead".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Stitch Together', 'Doctor Jane Foster', 'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (zone: 'battlefieldCards' | 'graveyardCards' | 'handCards', name: string, id: string, seat = 1) => {
    const card = copy(name, id, seat)
    seats[seat - 1][zone].push(card)
    return card
  }
  const offered: string[][] = []
  // Resolve everything; a target choice takes `pick` from the options.
  const resolveAll = (events: any[], pick: string) => {
    queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      let result: any
      if (state.pendingKeywordChoice) {
        const decision = state.pendingKeywordChoice.decision
        offered.push((decision.options ?? []).map((option: any) => option.value))
        result = resolvePendingKeywordChoice(seats, state, decision.chooserSeatId, { value: pick })
      } else {
        result = resolveTopOfStack(seats, state)
      }
      expect(result.ok, result.error).toBe(true)
      const more = result.events ?? []
      queueTriggeredAbilities(seats, state, more, getBattlefieldTriggeredAbilities(seats, more, state))
    }
  }
  const ids = (cardsInZone: any[]) => cardsInZone.map((card: any) => card.id)
  return { seats, state, put, offered, resolveAll, ids }
}

describe('graveyard returns that go to the battlefield instead', () => {
  it('returns the target creature card to your hand, or with threshold to the battlefield (Stitch Together)', () => {
    for (const fillers of [2, 6]) {
      const game = table()
      game.put('graveyardCards', 'Grizzly Bears', 'gy-bears')
      for (let index = 0; index < fillers; index += 1) game.put('graveyardCards', 'Forest', `gy-forest-${index}`)
      game.put('graveyardCards', 'Grizzly Bears', 'their-bears', 2)
      const spell = game.put('handCards', 'Stitch Together', 'stitch')
      const cast = (targetCardId: string) => castSpell(game.seats, game.state, 1, spell.id, getCardSpellDefinition(spell),
        { targetCardId }, [], {})
      // Only a creature card in your own graveyard.
      expect(cast('their-bears').ok).toBe(false)
      expect(cast('gy-forest-0').ok).toBe(false)
      const response: any = cast('gy-bears')
      expect(response.ok, response.error).toBe(true)
      game.resolveAll(response.events ?? [], '')
      // Seven or more cards in your graveyard (the target and six Forests): to the battlefield.
      if (fillers === 6) {
        expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['gy-bears'])
        expect(game.ids(game.seats[0].handCards)).toEqual([])
      } else {
        expect(game.ids(game.seats[0].handCards)).toEqual(['gy-bears'])
        expect(game.ids(game.seats[0].battlefieldCards)).toEqual([])
      }
      expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-bears'])
    }
  })

  it('returns the target to your hand, or to the battlefield if you gained life this turn (Doctor Jane Foster)', () => {
    for (const gained of [0, 2]) {
      const game = table()
      if (gained) game.state.lifeGainedBySeatThisTurn = { 1: gained }
      game.put('graveyardCards', 'Grizzly Bears', 'gy-bears')
      game.put('graveyardCards', 'Grizzly Bears', 'their-bears', 2)
      const doctor = game.put('handCards', 'Doctor Jane Foster', 'doctor')
      const cast: any = castSpell(game.seats, game.state, 1, 'doctor', getCardSpellDefinition(doctor), {}, getBattlefieldTriggeredAbilities)
      expect(cast.ok, cast.error).toBe(true)
      game.resolveAll(cast.events ?? [], 'gy-bears')
      expect(game.offered[0]).toEqual(['gy-bears'])
      if (gained) {
        expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['doctor', 'gy-bears'])
        expect(game.ids(game.seats[0].handCards)).toEqual([])
      } else {
        expect(game.ids(game.seats[0].handCards)).toEqual(['gy-bears'])
        expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['doctor'])
      }
    }
  })
})
