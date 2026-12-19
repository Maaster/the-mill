import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RC1: "exile target ..., then return that card to the battlefield under its
// owner's control with a +1/+1 counter on it" (Daydream, Spaceshift,
// Lilysplash Mentor) or "tapped" (The Mighty Thor, Jane Foster).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Daydream', 'Spaceshift', 'Lilysplash Mentor', 'The Mighty Thor, Jane Foster',
    'Grizzly Bears', 'Hill Giant', 'Sol Ring'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId = 1) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const answers: any[] = []
  const resolveAll = () => {
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      if (state.pendingKeywordChoice) {
        const answer = answers.shift()
        expect(answer, JSON.stringify(state.pendingKeywordChoice.decision)).toBeDefined()
        const answered: any = resolvePendingKeywordChoice(seats, state, 1, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state)
      expect(resolved.ok, resolved.error).toBe(true)
      const events = [...(resolved.events ?? []), ...(performStateBasedActions(seats, state)?.events ?? [])]
      queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
    }
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards.map((card: any) => ({ card, seat })))
    .find((entry) => entry.card.id === id)
  return { seats, state, copy, cast, resolveAll, answers, find }
}

describe('exile, then return with a counter or tapped (RC1)', () => {
  it('returns your creature under its owner\'s control with a +1/+1 counter (Daydream)', () => {
    const game = table()
    // An opponent's Hill Giant you control returns under its owner's control.
    game.seats[0].battlefieldCards.push({ ...game.copy('Grizzly Bears', 'bears'), rotation: 90, damageMarked: 1 },
      game.copy('Hill Giant', 'giant', 2))
    game.cast('Daydream', { targetCardId: 'bears' })
    const bears = game.find('bears')
    expect(bears.seat.id).toBe(1)
    expect(bears.card).toMatchObject({ plusOneCounters: 1, rotation: 0, damageMarked: 0 })
    expect(game.seats[0].exileCards).toHaveLength(0)
    game.cast('Daydream', { targetCardId: 'giant' })
    expect(game.find('giant')).toMatchObject({ seat: { id: 2 }, card: { plusOneCounters: 1 } })
  })

  it('returns an opponent\'s artifact with a +1/+1 counter, and a token stays exiled (Spaceshift)', () => {
    const game = table()
    game.seats[1].battlefieldCards.push(game.copy('Sol Ring', 'ring', 2),
      { ...game.copy('Grizzly Bears', 'token', 2), isToken: true })
    game.cast('Spaceshift', { targetCardId: 'ring' })
    expect(game.find('ring')).toMatchObject({ seat: { id: 2 }, card: { plusOneCounters: 1 } })
    game.cast('Spaceshift', { targetCardId: 'token' })
    expect(game.find('token')).toBeUndefined()
  })

  it('blinks another creature you control as a sorcery (Lilysplash Mentor)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Lilysplash Mentor', 'mentor'), game.copy('Grizzly Bears', 'bears'))
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'mentor', 0, 'bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolveAll()
    expect(game.find('bears')).toMatchObject({ seat: { id: 1 }, card: { plusOneCounters: 1 } })
    expect(activateLandAbility(game.seats, game.state, 1, 'mentor', 0, 'mentor')).toMatchObject({ ok: false })
  })

  it('returns the target tapped when Thor attacks (The Mighty Thor, Jane Foster)', () => {
    const game = table()
    game.state.step = 'declareAttackers'
    game.seats[0].battlefieldCards.push(game.copy('The Mighty Thor, Jane Foster', 'thor'))
    game.seats[1].battlefieldCards.push(game.copy('Hill Giant', 'giant', 2))
    const events = [{ type: 'creature-attacks', cardId: 'thor', seatId: 1, attackIndex: 0, attackCount: 1,
      defenderSeatId: 2, targetSeatId: 2 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    game.answers.push({ cardIds: ['giant'] })
    game.resolveAll()
    expect(game.find('giant')).toMatchObject({ seat: { id: 2 }, card: { rotation: 90 } })
    expect(game.find('giant').card.plusOneCounters ?? 0).toBe(0)
  })
})
