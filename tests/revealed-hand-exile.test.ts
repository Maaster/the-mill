import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { activateLandAbility, createRulesRuntimeState, queueTriggeredAbilities, resolvePendingKeywordChoice }
  from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { triggerTargetView } from './support/trigger-targets'

// ZC3: "target opponent reveals their hand. You choose a nonland card from it
// and exile that card", and "if that creature is a Zombie, exile it".
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Thought-Knot Seer', 'Holy Justiciar', 'Forest', 'Lightning Bolt', 'Grizzly Bears',
    'Gravedigger'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    const resolved: any = resolveTopOfStack(seats, state)
    expect(resolved.ok, resolved.error).toBe(true)
    queueTriggeredAbilities(seats, state, resolved.events ?? [], getBattlefieldTriggeredAbilities)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id).sort()
  return { seats, state, copy, resolve, ids }
}

describe('a card chosen from a revealed hand, exiled', () => {
  it('offers only the nonland cards and exiles the chosen one (Thought-Knot Seer)', () => {
    const game = table()
    game.seats[1].handCards.push(game.copy('Forest', 'their-forest', 2), game.copy('Lightning Bolt', 'their-bolt', 2),
      game.copy('Grizzly Bears', 'their-bears', 2))
    const seer = game.copy('Thought-Knot Seer', 'seer')
    game.seats[0].handCards.push(seer)
    const cast: any = castSpell(game.seats, game.state, 1, seer.id, getCardSpellDefinition(seer), {}, getBattlefieldTriggeredAbilities)
    expect(cast.ok, cast.error).toBe(true)
    game.resolve()
    // The enters trigger targets the only opponent.
    if (triggerTargetView(game.state)) expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { value: '2' }).ok).toBe(true)
    game.resolve()
    const decision = game.state.pendingKeywordChoice?.decision
    expect(decision).toMatchObject({ type: 'chooseObjects' })
    expect(decision.options.map((option: any) => option.id).sort()).toEqual(['their-bears', 'their-bolt'])
    expect(resolvePendingKeywordChoice(game.seats, game.state, 1, { cardIds: ['their-bolt'] }).ok).toBe(true)
    expect(game.ids(game.seats[1].exileCards)).toEqual(['their-bolt'])
    expect(game.ids(game.seats[1].handCards)).toEqual(['their-bears', 'their-forest'])
  })

  it('exiles a tapped target only if it is a Zombie (Holy Justiciar)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Holy Justiciar', 'justiciar'))
    game.seats[1].battlefieldCards.push(game.copy('Gravedigger', 'zombie', 2), game.copy('Grizzly Bears', 'bears', 2))
    const zombie: any = activateLandAbility(game.seats, game.state, 1, 'justiciar', 0, 'zombie')
    expect(zombie.ok, zombie.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].exileCards)).toEqual(['zombie'])

    game.seats[0].battlefieldCards[0].rotation = 0
    const bears: any = activateLandAbility(game.seats, game.state, 1, 'justiciar', 0, 'bears')
    expect(bears.ok, bears.error).toBe(true)
    game.resolve()
    expect(game.ids(game.seats[1].exileCards)).toEqual(['zombie'])
    expect(game.seats[1].battlefieldCards.find((card: any) => card.id === 'bears').rotation).toBe(90)
  })
})
