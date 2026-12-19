import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { performStateBasedActions } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// RC2: a card put onto the battlefield from a graveyard or a hand is bound
// for the later steps: "That creature gains haste. At the beginning of the
// next end step, sacrifice it" (Apprentice Necromancer, Sneak Attack), "If
// it's a Dragon, put two +1/+1 counters on it" (Fearsome Awakening).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Apprentice Necromancer', 'Sneak Attack', 'Fearsome Awakening', 'Kami of Industry',
    'Hill Giant', 'Shivan Dragon', 'Sol Ring', 'Grizzly Bears'])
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
  const activate = (id: string, targetCardId?: string) => {
    const activated: any = activateLandAbility(seats, state, 1, id, 0, targetCardId)
    expect(activated.ok, activated.error).toBe(true)
    resolveAll()
  }
  const cast = (name: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, `spell-${name}`)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets)
    expect(response.ok, response.error).toBe(true)
    resolveAll()
  }
  // Move to the end step and resolve the delayed triggers.
  const endStep = () => {
    state.step = 'postcombatMain'
    const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
    Object.assign(state, advanced.turnState)
    expect(state.step).toBe('endStep')
    resolveAll()
  }
  const find = (id: string) => seats[0].battlefieldCards.find((card: any) => card.id === id)
  const hasHaste = (card: any) => deriveCardCharacteristics(card, state.continuousEffects ?? [], seats, state)
    .keywords.includes('Haste')
  return { seats, state, copy, activate, cast, endStep, resolveAll, answers, find, hasHaste }
}

describe('the card a step put onto the battlefield, for later steps (RC2)', () => {
  it('returns a creature card with haste and sacrifices it at the next end step (Apprentice Necromancer)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Apprentice Necromancer', 'necromancer'), game.copy('Grizzly Bears', 'bears'))
    game.seats[0].graveyardCards.push(game.copy('Hill Giant', 'giant'))
    game.activate('necromancer', 'giant')
    const giant = game.find('giant')
    expect(giant).toBeDefined()
    expect(game.hasHaste(giant)).toBe(true)
    expect(game.hasHaste(game.find('bears'))).toBe(false)
    game.endStep()
    expect(game.find('giant')).toBeUndefined()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toContain('giant')
    expect(game.find('bears')).toBeDefined()
  })

  it('puts a creature card from your hand onto the battlefield with haste, sacrificed at the end step (Sneak Attack)', () => {
    const game = table()
    game.seats[0].battlefieldCards.push(game.copy('Sneak Attack', 'sneak'))
    game.seats[0].handCards.push(game.copy('Shivan Dragon', 'dragon'))
    game.answers.push({ value: 'dragon' })
    game.activate('sneak')
    expect(game.hasHaste(game.find('dragon'))).toBe(true)
    // Declining puts nothing onto the battlefield.
    game.seats[0].handCards.push(game.copy('Hill Giant', 'giant'))
    game.answers.push({ value: 'decline' })
    game.activate('sneak')
    expect(game.find('giant')).toBeUndefined()
    game.endStep()
    expect(game.find('dragon')).toBeUndefined()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['dragon'])
    expect(game.seats[0].handCards.map((card: any) => card.id)).toEqual(['giant'])
  })

  it('puts two +1/+1 counters on the returned creature only if it\'s a Dragon (Fearsome Awakening)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Shivan Dragon', 'dragon'), game.copy('Hill Giant', 'giant'))
    game.cast('Fearsome Awakening', { targetCardId: 'dragon' })
    expect(game.find('dragon')?.plusOneCounters).toBe(2)
    game.cast('Fearsome Awakening', { targetCardId: 'giant' })
    expect(game.find('giant')?.plusOneCounters ?? 0).toBe(0)
  })

  it('returns an artifact card with haste and sacrifices it at the next end step (Kami of Industry)', () => {
    const game = table()
    game.seats[0].graveyardCards.push(game.copy('Sol Ring', 'ring'))
    game.seats[0].battlefieldCards.push(game.copy('Kami of Industry', 'kami'))
    const events = [{ type: 'permanent-entered', cardId: 'kami', seatId: 1, ownerSeatId: 1 }]
    queueTriggeredAbilities(game.seats, game.state, events, getBattlefieldTriggeredAbilities(game.seats, events, game.state))
    // The trigger's graveyard target.
    expect(game.state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseOption', options: [{ value: 'ring' }] })
    game.answers.push({ value: 'ring' })
    game.resolveAll()
    expect(game.find('ring')).toBeDefined()
    expect(game.hasHaste(game.find('ring'))).toBe(true)
    game.endStep()
    expect(game.find('ring')).toBeUndefined()
    expect(game.seats[0].graveyardCards.map((card: any) => card.id)).toEqual(['ring'])
  })
})
