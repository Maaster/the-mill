import { beforeAll, describe, expect, it } from 'vitest'
import '../server/engine/index.mjs'
import { getBattlefieldTriggeredAbilities, refreshBattlefieldRuleEffects } from '../server/card-rules.mjs'
import { declareAttacker, passPriority } from '../server/combat-rules.mjs'
import { deriveCardCharacteristics } from '../server/rules-characteristics.mjs'
import { createRulesRuntimeState, resolvePendingKeywordChoice } from '../server/rules-engine.mjs'
import { resolveTopOfStack } from '../server/rules-resolution.mjs'
import { queueTriggeredAbilities } from '../server/rules-stack.mjs'
import { destroyPermanentForRules } from '../server/rules-state.mjs'
import { loadCommanderCardMap } from './support/game-fixtures'
import { triggerTargetView } from './support/trigger-targets'

// TT7: "Hellbent — ..., if you have no cards in hand" (Headless Specter,
// Jagged Poppet, Slaughterhouse Bouncer) and "if it's the first combat phase
// of the turn" on attack triggers that add a combat phase (Finest Hour,
// Karlach, Fury of Avernus).
let cards: Map<string, any>

beforeAll(async () => {
  cards = await loadCommanderCardMap(['Headless Specter', 'Jagged Poppet', 'Slaughterhouse Bouncer', 'Finest Hour',
    'Karlach, Fury of Avernus', 'Grizzly Bears', 'Forest'])
})

function table(step = 'precombatMain') {
  const copy = (name: string, id: string, ownerSeatId: number) => ({ ...structuredClone(cards.get(name)), id, ownerSeatId,
    rotation: 0, damageMarked: 0, x: 0, y: 0, enteredTurnNumber: 0 })
  const seats: any[] = [1, 2].map((id) => ({ id, resumeToken: `seat-${id}`, lifeTotal: 20, occupied: true,
    handCards: [], battlefieldCards: [], graveyardCards: [], exileCards: [],
    mainDeck: [1, 2, 3, 4].map((n) => copy('Forest', `library-${id}-${n}`, id)),
    manaCounters: { white: 0, blue: 0, black: 0, red: 0, green: 0, colorless: 0 } }))
  const state: any = { ...createRulesRuntimeState(), rulesEnabled: true, turnNumber: 3, step, combatPhaseNumber: 1,
    activeSeatId: 1, prioritySeatId: 1, passedPrioritySeatIds: [], stack: [], continuousEffects: [], attackers: [], blockers: [] }
  const put = (seat: number, name: string, id: string) => {
    const permanent = copy(name, id, seat)
    seats[seat - 1].battlefieldCards.push(permanent)
    return permanent
  }
  const hand = (seat: number, count: number) => {
    for (let n = 0; n < count; n += 1) seats[seat - 1].handCards.push(copy('Forest', `hand-${seat}-${n}-${Math.random()}`, seat))
  }
  const trigger = (events: any[]) => queueTriggeredAbilities(seats, state, events, getBattlefieldTriggeredAbilities(seats, events, state))
  const resolveAll = () => {
    for (let guard = 0; state.stack.length > 0 && !state.pendingKeywordChoice; guard += 1) {
      expect(guard).toBeLessThan(20)
      const resolved: any = resolveTopOfStack(seats, state, getBattlefieldTriggeredAbilities)
      expect(resolved.ok, resolved.error).toBe(true)
    }
  }
  const combatDamage = (sourceCardId: string, targetSeatId: number, amount: number) => trigger([{ type: 'damage-dealt',
    sourceCardId, sourceControllerSeatId: 1, sourceIsCreature: true, targetSeatId, amount, combatDamage: true }])
  // Both players pass priority until the declare attackers step ends.
  const attack = (...ids: string[]) => {
    for (const id of ids) {
      const declared: any = declareAttacker(seats, state, 1, id, 2)
      expect(declared.ok, declared.error).toBe(true)
    }
    for (let guard = 0; state.step === 'declareAttackers'; guard += 1) {
      expect(guard).toBeLessThan(20)
      if (state.stack.length > 0) {
        resolveAll()
        continue
      }
      const passed: any = passPriority(seats, state, state.prioritySeatId, getBattlefieldTriggeredAbilities)
      expect(passed.ok, passed.error).toBe(true)
      const next = passed.turnState ?? state
      for (const key of Object.keys(state)) if (!(key in next)) delete state[key]
      Object.assign(state, next)
      refreshBattlefieldRuleEffects(seats, state)
    }
  }
  const find = (id: string) => seats.flatMap((seat) => seat.battlefieldCards).find((card: any) => card.id === id)
  return { seats, state, put, hand, trigger, resolveAll, combatDamage, attack, find }
}

describe('Hellbent — if you have no cards in hand', () => {
  it('makes the player discard at random only while your hand is empty (Headless Specter)', () => {
    const game = table()
    game.put(1, 'Headless Specter', 'specter')
    game.hand(2, 3)
    game.hand(1, 1)
    expect(game.combatDamage('specter', 2, 2)).toBe(0)
    game.seats[0].handCards = []
    expect(game.combatDamage('specter', 2, 2)).toBe(1)
    game.resolveAll()
    expect(game.seats[1].handCards).toHaveLength(2)
  })

  it('makes the player discard cards equal to the damage (Jagged Poppet)', () => {
    const game = table()
    game.put(1, 'Jagged Poppet', 'poppet')
    game.hand(2, 4)
    expect(game.combatDamage('poppet', 2, 3)).toBe(1)
    game.resolveAll()
    const answer = () => {
      for (let guard = 0; game.state.pendingKeywordChoice; guard += 1) {
        expect(guard).toBeLessThan(10)
        const decision = game.state.pendingKeywordChoice.decision ?? game.state.pendingKeywordChoice
        // One card at a time ("Choose a card to discard (3 left)").
        const answered: any = resolvePendingKeywordChoice(game.seats, game.state, decision.chooserSeatId ?? 2,
          { value: decision.options[0].value }, getBattlefieldTriggeredAbilities)
        expect(answered.ok, answered.error).toBe(true)
        game.resolveAll()
      }
    }
    answer()
    expect(game.seats[1].handCards).toHaveLength(1)
  })

  it('gives target creature -3/-3 when it dies with your hand empty, not otherwise (Slaughterhouse Bouncer)', () => {
    const withCard = table()
    withCard.put(1, 'Slaughterhouse Bouncer', 'bouncer')
    withCard.put(2, 'Grizzly Bears', 'bear')
    withCard.hand(1, 1)
    const kept: any = destroyPermanentForRules(withCard.seats, withCard.state, 'bouncer')
    expect(withCard.trigger([kept.event])).toBe(0)

    const game = table()
    game.put(1, 'Slaughterhouse Bouncer', 'bouncer')
    game.put(2, 'Grizzly Bears', 'bear')
    const destroyed: any = destroyPermanentForRules(game.seats, game.state, 'bouncer')
    expect(game.trigger([destroyed.event])).toBe(1)
    if (triggerTargetView(game.state)) {
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, 1, { value: 'bear' }, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
    }
    game.resolveAll()
    expect(game.seats[1].graveyardCards.map((card: any) => card.id)).toEqual(['bear'])
  })
})

describe("if it's the first combat phase of the turn", () => {
  it('untaps the lone attacker and adds a combat phase in the first combat only (Finest Hour)', () => {
    const game = table('declareAttackers')
    game.put(1, 'Finest Hour', 'finest-hour')
    game.put(1, 'Grizzly Bears', 'bear')
    game.attack('bear')
    expect(game.find('bear').rotation).toBe(0)
    expect(game.state.additionalCombatPhasesPending).toBe(1)
    const power: any = deriveCardCharacteristics(game.find('bear'), game.state.continuousEffects, game.seats, game.state)
    expect(power.power).toBe(3)

    const second = table('declareAttackers')
    second.state.combatPhaseNumber = 2
    second.put(1, 'Finest Hour', 'finest-hour')
    second.put(1, 'Grizzly Bears', 'bear')
    second.attack('bear')
    expect(second.find('bear').rotation).toBe(90)
    expect(second.state.additionalCombatPhasesPending ?? 0).toBe(0)
  })

  it('untaps all attacking creatures, which gain first strike, and adds a combat phase (Karlach, Fury of Avernus)', () => {
    const game = table('declareAttackers')
    game.put(1, 'Karlach, Fury of Avernus', 'karlach')
    game.put(1, 'Grizzly Bears', 'bear')
    game.attack('karlach', 'bear')
    expect([game.find('karlach').rotation, game.find('bear').rotation]).toEqual([0, 0])
    const keywords: any = deriveCardCharacteristics(game.find('bear'), game.state.continuousEffects, game.seats, game.state).keywords
    expect(keywords.map((keyword: string) => keyword.toLowerCase())).toContain('first strike')
    expect(game.state.additionalCombatPhasesPending).toBe(1)
  })
})
