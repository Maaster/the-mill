import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZS3: "return target land card from your graveyard to the battlefield
// (tapped)".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Titania, Protector of Argoth', 'Floral Evoker', 'Forest', 'Grizzly Bears'])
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
  return { seats, state, put, offered, resolveAll }
}

describe('land cards returned from your graveyard', () => {
  it('returns the target land card untapped as Titania enters; only land cards in your graveyard are offered', () => {
    const game = table()
    game.put('graveyardCards', 'Forest', 'gy-forest')
    game.put('graveyardCards', 'Grizzly Bears', 'gy-bears')
    game.put('graveyardCards', 'Forest', 'their-forest', 2)
    const titania = game.put('handCards', 'Titania, Protector of Argoth', 'titania')
    const cast: any = castSpell(game.seats, game.state, 1, 'titania', getCardSpellDefinition(titania), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolveAll(cast.events ?? [], 'gy-forest')
    expect(game.offered[0]).toEqual(['gy-forest'])
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'gy-forest')).toMatchObject({ rotation: 0 })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['gy-bears'])
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['their-forest'])
  })

  it('discards a creature card to return the target land card tapped (Floral Evoker)', () => {
    const game = table()
    game.put('battlefieldCards', 'Floral Evoker', 'evoker')
    game.put('graveyardCards', 'Forest', 'gy-forest')
    game.put('handCards', 'Grizzly Bears', 'hand-bears')
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'evoker', 0, 'gy-forest', undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
      [{ cardIds: ['hand-bears'] }])
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll(activated.events ?? [], '')
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'gy-forest')).toMatchObject({ rotation: 90 })
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['hand-bears'])
    // Landfall: the returned Forest puts a +1/+1 counter on Floral Evoker.
    expect(game.seats[0].battlefieldCards.find((card: any) => card.id === 'evoker')?.plusOneCounters).toBe(1)
  })
})
