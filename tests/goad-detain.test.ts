import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition } from '../server/card-rules.mjs'
import { advanceCombatStep, advanceTurnWithCombat, declareAttacker, declareBlocker } from '../server/combat-rules.mjs'
import { castSpell } from '../server/rules-casting.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { activateLandAbility, queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'

// KA2: goad (701.15) and detain (701.35) as the combatRequirement op.
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Disrupt Decorum', 'Coronation of Chaos', 'Azorius Justiciar', 'Lavinia of the Tenth',
    'Grizzly Bears', 'Prodigal Pyromancer', 'Sol Ring', 'Craw Wurm', 'Forest'])
})

// Three players: you (seat 1) and two opponents.
function table() {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2, 3].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true, handCards: [],
    battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3].map((index) => copy('Forest', `deck-${id}-${index}`, id)),
    manaCounters: { white: 9, blue: 9, black: 9, red: 9, green: 9, colorless: 9 } }))
  let state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 2, step: 'precombatMain',
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [] }
  const resolve = () => {
    while (state.stack.length > 0 && !state.pendingKeywordChoice) {
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const put = (seat: number, name: string, id: string) => {
    const card = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(card)
    return card
  }
  const cast = (name: string, targets: any = {}) => {
    const spell = copy(name, `spell-${name}`, 1)
    seats[0].handCards.push(spell)
    const response: any = castSpell(seats, state, 1, spell.id, getCardSpellDefinition(spell), targets, getBattlefieldTriggeredAbilities)
    expect(response.ok, response.error).toBe(true)
    resolve()
  }
  // A creature enters under your control; its enters trigger may ask for targets.
  const enter = (name: string, id: string, targetIds?: string[]) => {
    const source = put(1, name, id)
    const event = { type: 'permanent-entered', cardId: source.id, seatId: 1 }
    queueTriggeredAbilities(seats, state, [event], getBattlefieldTriggeredAbilities(seats, [event], state))
    if (targetIds) {
      expect(state.pendingKeywordChoice?.decision).toMatchObject({ type: 'chooseObjects' })
      const answered: any = resolvePendingKeywordChoice(seats, state, 1, { cardIds: targetIds })
      expect(answered.ok, answered.error).toBe(true)
    }
    resolve()
    return source
  }
  // The next player's turn begins, at their declare attackers step.
  const nextTurn = () => {
    state = advanceTurnWithCombat(seats, { ...state, step: 'cleanup' })
    return state
  }
  const atStep = (step: string, active: number) => Object.assign(state, { step, activeSeatId: active, prioritySeatId: active })
  // Advance through the combat steps (the next step's state replaces this one in place).
  const advanceTo = (step: string) => {
    for (let guard = 0; state.step !== step; guard += 1) {
      expect(guard, `reaching ${step} from ${state.step}`).toBeLessThan(12)
      const advanced: any = advanceCombatStep(seats, state, getBattlefieldTriggeredAbilities)
      expect(advanced.ok, advanced.error).toBe(true)
      for (const key of Object.keys(state)) delete state[key]
      Object.assign(state, advanced.turnState)
    }
  }
  return { seats, get state() { return state }, put, cast, enter, nextTurn, atStep, advanceTo }
}

describe('goad', () => {
  it('Disrupt Decorum goads every creature you don\'t control until your next turn', () => {
    const game = table()
    const mine = game.put(1, 'Grizzly Bears', 'mine')
    const theirs = game.put(2, 'Grizzly Bears', 'theirs')
    const other = game.put(3, 'Grizzly Bears', 'other')
    game.cast('Disrupt Decorum')
    expect(theirs.goadedBySeatIds).toEqual([1])
    expect(other.goadedBySeatIds).toEqual([1])
    expect(mine.goadedBySeatIds).toBeUndefined()
    // On seat 2's turn the goaded creature must attack, and a player other than you.
    game.atStep('declareAttackers', 2)
    expect(declareAttacker(game.seats, game.state, 2, theirs.id, 1).ok).toBe(false)
    expect(declareAttacker(game.seats, game.state, 2, theirs.id, 3).ok).toBe(true)
  })

  it('Coronation of Chaos: up to three target creatures can\'t block this turn and are goaded', () => {
    const game = table()
    const targets = ['a', 'b', 'c'].map((id) => game.put(2, 'Grizzly Bears', id))
    const untouched = game.put(2, 'Grizzly Bears', 'd')
    game.cast('Coronation of Chaos', { targetCardIds: targets.map((card) => card.id) })
    expect(targets.map((card) => card.goadedBySeatIds)).toEqual([[1], [1], [1]])
    expect(untouched.goadedBySeatIds).toBeUndefined()
    const attacker = game.put(1, 'Grizzly Bears', 'attacker')
    game.advanceTo('declareAttackers')
    const declared: any = declareAttacker(game.seats, game.state, 1, attacker.id, 2)
    expect(declared.ok, declared.error).toBe(true)
    game.advanceTo('declareBlockers')
    expect(game.state.step).toBe('declareBlockers')
    expect(declareBlocker(game.seats, game.state, 2, 'a', attacker.id).ok).toBe(false)
    const blocked: any = declareBlocker(game.seats, game.state, 2, 'd', attacker.id)
    expect(blocked.ok, blocked.error).toBe(true)
  })
})

describe('detain', () => {
  it('Azorius Justiciar detains up to two creatures: no attacks, blocks or activations until your next turn', () => {
    const game = table()
    const pyromancer = game.put(2, 'Prodigal Pyromancer', 'pyromancer')
    const bears = game.put(2, 'Grizzly Bears', 'bears')
    const free = game.put(2, 'Grizzly Bears', 'free')
    game.enter('Azorius Justiciar', 'justiciar', ['pyromancer', 'bears'])
    game.state.prioritySeatId = 2
    expect(activateLandAbility(game.seats, game.state, 2, pyromancer.id, 0, undefined, undefined, 1))
      .toMatchObject({ ok: false, error: expect.stringContaining('cannot activate abilities') })
    game.nextTurn()
    game.atStep('declareAttackers', 2)
    expect(declareAttacker(game.seats, game.state, 2, bears.id, 1).ok).toBe(false)
    expect(declareAttacker(game.seats, game.state, 2, free.id, 1).ok).toBe(true)
    // Your next turn ends it.
    game.nextTurn()
    game.nextTurn()
    expect(game.state.activeSeatId).toBe(1)
    game.atStep('precombatMain', 1)
    expect(bears.cantAttackBlockUntilNextTurn).toBeUndefined()
    game.state.prioritySeatId = 2
    const activated: any = activateLandAbility(game.seats, game.state, 2, pyromancer.id, 0, undefined, undefined, 1)
    expect(activated.ok, activated.error).toBe(true)
  })

  it('Lavinia of the Tenth detains each nonland permanent your opponents control with mana value 4 or less', () => {
    const game = table()
    const ring = game.put(2, 'Sol Ring', 'ring')
    const wurm = game.put(2, 'Craw Wurm', 'wurm')
    const land = game.put(2, 'Forest', 'land')
    const mine = game.put(1, 'Grizzly Bears', 'mine')
    game.enter('Lavinia of the Tenth', 'lavinia')
    expect(ring.activatedAbilitiesDisabledUntilNextTurn).toMatchObject({ controllerSeatId: 1 })
    game.state.prioritySeatId = 2
    expect(activateLandAbility(game.seats, game.state, 2, ring.id))
      .toMatchObject({ ok: false, error: expect.stringContaining('cannot activate abilities') })
    expect(wurm.cantAttackBlockUntilNextTurn).toBeUndefined()
    expect(land.cantAttackBlockUntilNextTurn).toBeUndefined()
    expect(mine.cantAttackBlockUntilNextTurn).toBeUndefined()
    // A detained permanent that leaves is a new object (400.7).
    destroyPermanentForRules(game.seats, game.state, ring.id)
    expect(ring.activatedAbilitiesDisabledUntilNextTurn).toBeUndefined()
  })
})
