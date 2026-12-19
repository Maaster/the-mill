import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// GY1: "exile all <permanents>", "return all <cards> from your graveyard",
// "exile that player's graveyard" as a step of a spell or a triggered ability.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Angel of Glory\'s Rise', 'Go Blank', 'Soulquake', 'Walking Corpse', 'Elite Vanguard',
    'Grizzly Bears', 'Forest'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const trigger = (event: any) => {
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    return resolveTopOfStack(seats, state) as any
  }
  const cast = (name: string, targets: any = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
    expect(response.ok, response.error).toBe(true)
    return resolveTopOfStack(seats, state) as any
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, trigger, cast, ids }
}

describe('ChangeZoneAll as a follow-up step', () => {
  it('exiles all Zombies, then returns your Human creature cards (Angel of Glory\'s Rise)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Angel of Glory\'s Rise', 'angel'), game.copy('Walking Corpse', 'my-zombie'))
    game.seats[1].battlefieldCards.push(game.copy('Walking Corpse', 'their-zombie', 2), game.copy('Grizzly Bears', 'bears', 2))
    game.seats[0].graveyardCards.push(game.copy('Elite Vanguard', 'human'), game.copy('Grizzly Bears', 'my-bears'))
    game.seats[1].graveyardCards.push(game.copy('Elite Vanguard', 'their-human', 2))
    expect(game.trigger({ type: 'permanent-entered', cardId: 'angel', seatId: 1 }).ok).toBe(true)
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['angel', 'human'])
    expect(game.ids(game.seats[1].battlefieldCards)).toEqual(['bears'])
    expect([...game.ids(game.seats[0].exileCards), ...game.ids(game.seats[1].exileCards)]).toEqual(['my-zombie', 'their-zombie'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['my-bears'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['their-human'])
  })

  it('exiles the graveyard of the player who discarded (Go Blank)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Forest', 'f1', 2), game.copy('Forest', 'f2', 2))
    game.seats[1].graveyardCards.push(game.copy('Grizzly Bears', 'old', 2))
    game.seats[0].graveyardCards.push(game.copy('Grizzly Bears', 'mine'))
    let result = game.cast('Go Blank', { targetSeatId: 2 })
    // The targeted player chooses the cards to discard, one at a time.
    while (result?.pendingKeywordChoice) {
      const { decision } = game.state.pendingKeywordChoice
      expect(decision.chooserSeatId).toBe(2)
      result = resolvePendingKeywordChoice(game.seats, game.state, 2, { value: decision.options[0].value })
      expect(result.ok, result.error).toBe(true)
    }
    expect(game.seats[1].handCards).toHaveLength(0)
    expect(game.seats[1].graveyardCards).toHaveLength(0)
    expect(game.ids(game.seats[1].exileCards)).toEqual(['f1', 'f2', 'old'])
    expect(game.ids(game.seats[0].graveyardCards)).toEqual(['mine', 'spell-Go Blank'])
  })

  it('returns all creatures and all creature cards in graveyards to their owners\' hands (Soulquake)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Grizzly Bears', 'bears'), game.copy('Forest', 'forest'))
    game.seats[1].battlefieldCards.push(game.copy('Walking Corpse', 'zombie', 2))
    game.seats[1].graveyardCards.push(game.copy('Elite Vanguard', 'human', 2), game.copy('Forest', 'dead-forest', 2))
    expect(game.cast('Soulquake').ok).toBe(true)
    expect(game.ids(game.seats[0].battlefieldCards)).toEqual(['forest'])
    expect(game.ids(game.seats[0].handCards)).toEqual(['bears'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['human', 'zombie'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['dead-forest'])
  })
})
