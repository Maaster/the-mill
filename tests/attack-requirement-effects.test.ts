import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep, declareAttacker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState } from '../server/rules-engine.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// AR1: "target creature an opponent controls attacks you this turn if able"
// (508.1d), "creatures target player controls attack this turn if able"
// (611.2c), and "each creature your opponents control blocks this turn if
// able", on real catalog cards.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Alluring Siren', 'Incite War', 'Predatory Rampage', 'Grizzly Bears'])
})

function table() {
  const seats: any[] = [1, 2, 3].map((id) => ({ id, name: `Player ${id}`, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step: 'precombatMain',
    activeSeatId: 2, prioritySeatId: 2, passedPrioritySeatIds: [], stack: [], attackers: [], blockers: [], continuousEffects: [] }
  const put = (name: string, id: string, seatId: number) => {
    const card = { ...structuredClone(cards.get(name)), id, ownerSeatId: seatId, rotation: 0, damageMarked: 0, enteredTurnNumber: 0 }
    seats[seatId - 1].battlefieldCards.push(card)
    return card
  }
  const resolve = () => {
    while (state.stack.length) expect(resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities).ok).toBe(true)
  }
  const cast = (name: string, seatId: number, target: Record<string, unknown> = {}, choices: Record<string, unknown> = {}) => {
    const card = { ...structuredClone(cards.get(name)), id: `${name}-cast`, ownerSeatId: seatId }
    seats[seatId - 1].handCards.push(card)
    state.prioritySeatId = seatId
    const result: any = castSpell(seats, state, seatId, card.id, getCardSpellDefinition(card), target, getBattlefieldTriggeredAbilities, choices)
    expect(result.ok, result.error).toBe(true)
    resolve()
  }
  const declareAttackersStep = () => Object.assign(state, { step: 'declareAttackers', attackers: [], attackersFinalized: false })
  return { seats, state, put, resolve, cast, declareAttackersStep }
}

describe('AR1: attack and block requirements from resolved effects', () => {
  it('Alluring Siren: the target attacks you if able, not another player, and not at all when it can\'t', () => {
    const game = table()
    game.put('Alluring Siren', 'siren', 1)
    const bears = game.put('Grizzly Bears', 'bears', 2)
    game.state.prioritySeatId = 1
    const activated: any = activateLandAbility(game.seats, game.state, 1, 'siren', 0, 'bears')
    expect(activated.ok, activated.error).toBe(true)
    game.resolve()
    game.declareAttackersStep()
    expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities))
      .toMatchObject({ ok: false, error: expect.stringContaining('must attack Player 1') })
    expect(declareAttacker(game.seats, game.state, 2, 'bears', 3).ok).toBe(true)
    expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: false })
    game.declareAttackersStep()
    bears.rotation = 0
    expect(declareAttacker(game.seats, game.state, 2, 'bears', 1).ok).toBe(true)
    expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
  })

  it('Alluring Siren: a target that can\'t attack (tapped) has no requirement', () => {
    const game = table()
    game.put('Alluring Siren', 'siren', 1)
    const bears = game.put('Grizzly Bears', 'bears', 2)
    game.state.prioritySeatId = 1
    expect((activateLandAbility(game.seats, game.state, 1, 'siren', 0, 'bears') as any).ok).toBe(true)
    game.resolve()
    bears.rotation = 90
    game.declareAttackersStep()
    expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
  })

  it('Incite War: creatures the target player controls attack this turn if able, also one that arrives later', () => {
    const game = table()
    game.put('Grizzly Bears', 'bears', 2)
    game.cast('Incite War', 1, { targetSeatId: 2 }, { modeIndexes: [0] })
    // A creature that comes under that player's control after the spell resolved (611.2c).
    game.put('Grizzly Bears', 'late', 2)
    game.declareAttackersStep()
    expect(declareAttacker(game.seats, game.state, 2, 'bears', 1).ok).toBe(true)
    expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: false })
    expect(declareAttacker(game.seats, game.state, 2, 'late', 3).ok).toBe(true)
    expect(advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)).toMatchObject({ ok: true })
  })

  it('Predatory Rampage: creatures your opponents control block this turn if able; yours are unaffected', () => {
    const game = table()
    Object.assign(game.state, { activeSeatId: 1, prioritySeatId: 1 })
    const mine = game.put('Grizzly Bears', 'mine', 1)
    const theirs = game.put('Grizzly Bears', 'theirs', 2)
    game.cast('Predatory Rampage', 1)
    const keywords = (card: any) => deriveCardCharacteristics(card, game.state.continuousEffects, game.seats, game.state).keywords
    expect(keywords(theirs)).toContain('Blocks each combat if able')
    expect(keywords(mine)).not.toContain('Blocks each combat if able')
    expect(deriveCardCharacteristics(mine, game.state.continuousEffects, game.seats, game.state).power).toBe(5)
  })
})
