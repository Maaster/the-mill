import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility } from '../server/rules-stack.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// FC1: a permanent's creature fights a target creature ("this creature
// fights target creature", "you may have it fight ...", "that creature
// fights ..."), and two target creatures fighting each other (rule 701.14).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Somberwald Stag', 'Apex Altisaur', 'Gruul Ragebeast', 'Blood Feud', 'Brash Taunter',
    'Grizzly Bears', 'Hill Giant'])
})

function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [], mainDeck: [],
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  // Resolve the stack. Target choices take the next id of `picks` (or decline
  // when none is left); "you may" answers yes.
  const resolveAll = (picks: string[] = []) => {
    const prompts: string[] = []
    while (state.stack.length > 0 || state.pendingKeywordChoice) {
      const choice = state.pendingKeywordChoice
      if (choice) {
        const decision = choice.decision
        prompts.push(decision.prompt)
        // "Up to one target" is a chooseObjects decision (none chosen when no pick is left).
        const pick = picks.shift()
        const answer: any = decision.type === 'yesNo' ? { value: 'yes' }
          : decision.type === 'chooseObjects' ? { cardIds: pick ? [pick] : [] }
            : { value: pick ?? 'decline' }
        expect(decision.type !== 'chooseOption' || decision.options.some((option: any) => option.value === answer.value),
          `${decision.prompt}: ${answer.value}`).toBe(true)
        const answered = resolvePendingKeywordChoice(seats, state, choice.chooserSeatId, answer)
        expect(answered.ok, answered.error).toBe(true)
        continue
      }
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
    return prompts
  }
  const cast = (name: string, id: string, targets: Record<string, unknown> = {}) => {
    const spell = copy(name, id, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets,
      getBattlefieldTriggeredAbilities, {})
    expect(response.ok, response.error).toBe(true)
  }
  const ids = (zone: any[]) => zone.map((card: any) => card.id)
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  return { seats, state, put, cast, resolveAll, ids, find }
}

describe('fights', () => {
  it('lets an entering creature fight a target creature you don\'t control (Somberwald Stag)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.cast('Somberwald Stag', 'stag')
    game.resolveAll(['bears'])
    // The 4/3 Stag kills the 2/2 Bears and takes 2 damage, which it survives.
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears'])
    expect(game.find('stag').damageMarked).toBe(2)
  })

  it('fights again whenever it is dealt damage, and up to one target may be none (Apex Altisaur)', () => {
    const game = table()
    game.put(2, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    game.cast('Apex Altisaur', 'altisaur')
    // Enters: fights the Bears (2 damage), enrage: fights the Giant (3 more),
    // enrage again: no target left, so it declines.
    game.resolveAll(['bears', 'giant'])
    expect(game.ids(game.seats[1].graveyardCards).sort()).toEqual(['bears', 'giant'])
    expect(game.find('altisaur').damageMarked).toBe(5)
    expect(game.state.stack).toEqual([])
  })

  it('makes the entering creature fight, not the Ragebeast (Gruul Ragebeast)', () => {
    const game = table()
    game.put(1, 'Gruul Ragebeast', 'ragebeast')
    game.put(2, 'Grizzly Bears', 'bears')
    game.cast('Hill Giant', 'giant')
    game.resolveAll(['bears'])
    expect(game.ids(game.seats[1].graveyardCards)).toEqual(['bears'])
    expect(game.find('giant').damageMarked).toBe(2)
    expect(game.find('ragebeast').damageMarked).toBe(0)
  })

  it('has two target creatures fight each other (Blood Feud)', () => {
    const game = table()
    game.put(1, 'Grizzly Bears', 'bears')
    game.put(2, 'Hill Giant', 'giant')
    game.cast('Blood Feud', 'feud', { targetCardId: 'giant', secondTargetCardId: 'bears' })
    game.resolveAll()
    expect(game.ids(game.seats[0].graveyardCards).sort()).toEqual(['bears', 'feud'])
    expect(game.find('giant').damageMarked).toBe(2)
  })

  it('refuses the same creature as both targets (Blood Feud: "another target creature")', () => {
    const game = table()
    game.put(2, 'Hill Giant', 'giant')
    const spell = { ...structuredClone(cards.get('Blood Feud')), id: 'feud', ownerSeatId: 1, rotation: 0, damageMarked: 0, x: 0, y: 0 }
    game.seats[0].handCards.push(spell)
    const response: any = castSpell(game.seats, game.state, 1, 'feud', getCardSpellDefinition(spell),
      { targetCardId: 'giant', secondTargetCardId: 'giant' }, getBattlefieldTriggeredAbilities, {})
    expect(response.ok).toBe(false)
  })

  it('fights another target creature with an activated ability (Brash Taunter)', () => {
    const game = table()
    game.put(1, 'Brash Taunter', 'taunter')
    game.put(2, 'Hill Giant', 'giant')
    const activation: any = activateLandAbility(game.seats, game.state, 1, 'taunter', 0, 'giant')
    expect(activation.ok, activation.error).toBe(true)
    // The Taunter (1/1, indestructible) takes 3 and deals 1; its damage trigger
    // then deals 3 to the target opponent.
    game.resolveAll(['2'])
    expect(game.find('giant').damageMarked).toBe(1)
    expect(game.find('taunter').damageMarked).toBe(3)
    expect(game.seats[1].lifeTotal).toBe(17)
  })
})
