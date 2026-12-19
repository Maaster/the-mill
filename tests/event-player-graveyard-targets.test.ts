import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities } from '../server/card-rules.mjs'
import { createRulesRuntimeState, queueTriggeredAbilities } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { triggerTargetView } from './support/trigger-targets'
import { loadCommanderCardMap } from './support/game-fixtures'

// ZC20: a target card in the trigger event's player's graveyard: "exile
// target card from defending player's graveyard" (Graven Abomination) and
// "you may put target creature card from that player's graveyard onto the
// battlefield under your control" after combat damage (Scion of Darkness).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Graven Abomination', 'Scion of Darkness', 'Grizzly Bears', 'Hill Giant', 'Lightning Bolt'])
})

function table(source: string) {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'declareAttackers',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  seats[0].battlefieldCards.push(copy(source, 'source'))
  seats[0].graveyardCards.push(copy('Hill Giant', 'my-giant'))
  seats[1].graveyardCards.push(copy('Grizzly Bears', 'p2-bears', 2), copy('Lightning Bolt', 'p2-bolt', 2))
  seats[2].graveyardCards.push(copy('Hill Giant', 'p3-giant', 3))
  const trigger = (event: any) => queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
  const offered = () => (triggerTargetView(state)?.candidateCards ?? []).map((card: any) => card.id).sort()
  const choose = (id: string) => {
    const response: any = resolvePendingKeywordChoice(seats, state, 1, { value: id })
    expect(response.ok, response.error).toBe(true)
  }
  return { seats, state, trigger, offered, choose }
}

describe('a target card in the event player\'s graveyard', () => {
  it('offers only the defending player\'s graveyard cards, and exiles the one chosen (Graven Abomination)', () => {
    const game = table('Graven Abomination')
    game.trigger({ type: 'creature-attacks', cardId: 'source', seatId: 1, defenderSeatId: 2 })
    expect(game.offered()).toEqual(['p2-bears', 'p2-bolt'])
    game.choose('p2-bolt')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    expect(game.seats[1].exileCards.map((card: any) => card.id)).toEqual(['p2-bolt'])
  })

  it('puts a creature card from the damaged player\'s graveyard onto the battlefield under your control (Scion of Darkness)', () => {
    const game = table('Scion of Darkness')
    game.state.step = 'combatDamage'
    game.trigger({ type: 'damage-dealt', sourceCardId: 'source', targetSeatId: 3, amount: 6, combatDamage: true })
    expect(game.offered()).toEqual(['p3-giant'])
    game.choose('p3-giant')
    expect(resolveTopOfStack(game.seats, game.state).ok).toBe(true)
    if (game.state.pendingKeywordChoice) {
      const response: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'yes' })
      expect(response.ok, response.error).toBe(true)
    }
    expect(game.seats[0].battlefieldCards.map((card: any) => card.id)).toContain('p3-giant')
  })
})
