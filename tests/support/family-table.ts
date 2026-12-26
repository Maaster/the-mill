// The two-seat table of the authored family tests (round 25 and on): c3-table, the real combat of combat-table, X costs and a drain that answers choices.
import { expect } from 'vitest'
import { activateLandAbility, castSpell, resolveMadness } from '../../server/rules-engine.mjs'
import { getBattlefieldTriggeredAbilities, getCardSpellDefinition, refreshBattlefieldRuleEffects } from '../../server/card-rules.mjs'
import { advanceCombatStep } from '../../server/combat-rules.mjs'
import { resolveInspection, resolveLandcycling } from '../../server/table/library-actions.mjs'
import { destroyCreatureForRules } from '../../server/rules-state/rules-destruction.mjs'
import { findBattlefieldCard } from '../../server/rules-characteristics.mjs'
import { resolvePendingKeywordChoice, resolveTopOfStack } from '../../server/rules-resolution.mjs'
import { table as baseTable } from './c3-table'
import { advance, attack, attackAs, dealCombatDamage, pass, runTo } from './combat-table'

export type Answer = string | number | string[]

export function familyTable(cards: Map<string, any>) {
  const base = baseTable(cards)
  // As the game resolves: the triggers (delayed ones too) are queued once, with the battlefield's abilities.
  const resolveTop = () => {
    refreshBattlefieldRuleEffects(base.seats, base.state)
    const resolved: any = (resolveTopOfStack as any)(base.seats, base.state, getBattlefieldTriggeredAbilities)
    expect(resolved.ok, resolved.error).toBe(true)
    return resolved
  }
  const game = { ...base, resolve: resolveTop }
  const mana = () => { for (const seat of game.seats) for (const color of Object.keys(seat.manaCounters)) seat.manaCounters[color] = 20 }
  mana()
  // Answers: a value, a list of values (a counted choice), in order; without one the first option.
  const drain = (answers: Answer[] = []) => {
    const queue = [...answers]
    // A library search (an answer: the card, or several found one after another) and a scry or surveil (every card stays on top).
    const library = () => {
      for (const seat of game.seats) {
        while (seat.pendingLandcycling) {
          const next = queue[0]
          if (Array.isArray(next)) { if (next.length) { if (next.length === 1) queue.shift(); else queue[0] = next.slice(1) } } else queue.shift()
          const found = Array.isArray(next) ? next[0] : next ?? seat.pendingLandcycling.candidateCardIds[0] ?? null
          const done: any = resolveLandcycling(seat, found ?? null, Math.random, false, game.state, game.seats)
          expect(done.ok, done.error).toBe(true)
        }
        if (seat.pendingInspection) {
          const count = seat.pendingInspectionCount ?? 1
          const done: any = resolveInspection(seat, Array.from({ length: count }, () => 'top'), Array.from({ length: count }, (_, index) => index))
          expect(done.ok, done.error).toBe(true)
          delete game.state.pendingInspectionSeatId
        }
        while (seat.pendingMadness) {
          const done: any = resolveMadness(seat, 'graveyard')
          expect(done.ok, done.error).toBe(true)
        }
      }
    }
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice || game.seats.some((seat: any) => seat.pendingLandcycling || seat.pendingInspection || seat.pendingMadness)); guard += 1) {
      library()
      const choice = game.state.pendingKeywordChoice
      if (!choice && !game.state.stack.length) continue
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision
      const options = decision?.options ?? choice.options ?? []
      const next = queue.shift()
      const first = options[0]?.value ?? options[0]?.id
      if (Array.isArray(next)) game.answer(choice.chooserSeatId, { values: next, cardIds: next })
      // An ordering of cards (a dig's rest): in the order offered, unless an answer is given.
      else if (next === undefined && decision?.type === 'orderObjects') { const listed = options.map((option: any) => option.value ?? option.id); game.answer(choice.chooserSeatId, { values: listed, cardIds: listed }) }
      else game.answer(choice.chooserSeatId, { value: next ?? first ?? 'yes', ...(decision?.type === 'chooseNumber' ? { number: Number(next) } : {}) })
    }
    expect(queue).toEqual([])
  }
  const cast = (name: string, targets: any = {}, choices: any = {}, seatId = 1) => {
    mana()
    refreshBattlefieldRuleEffects(game.seats, game.state)
    return game.cast(seatId, name, `${name}-spell`, targets, choices)
  }
  // Cast it, queue its triggers and resolve everything.
  const run = (name: string, targets: any = {}, choices: any = {}, answers: Answer[] = []) => {
    const result = cast(name, targets, choices)
    expect(result.ok, result.error).toBe(true)
    game.trigger(result.events ?? [])
    drain(answers)
    return result
  }
  const activate = (cardId: string, options: any = {}) => {
    mana()
    return activateLandAbility(game.seats, game.state, options.seatId ?? 1, cardId, options.index ?? 0, options.targetCardId, options.xValue, options.targetSeatId,
      options.discardCardId, options.graveyardCardId, undefined, undefined, undefined, options.additionalPermanentCostCardIds, undefined, options.targetStackObjectId, options.color, options.colors, options.hybrid,
      options.targetCardIds, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, options.costPayments) as any
  }
  const act = (cardId: string, options: any = {}, answers: Answer[] = []) => {
    const result = activate(cardId, options)
    expect(result.ok, result.error).toBe(true)
    if (result.events) game.trigger(result.events)
    drain(answers)
  }
  const find = (id: string) => game.seats.flatMap((seat: any) => seat.battlefieldCards).find((card: any) => card.id === id)
  const seatOf = (id: string) => game.seats.find((seat: any) => seat.battlefieldCards.some((card: any) => card.id === id))?.id
  const zone = (seatId: number, name: 'handCards' | 'graveyardCards' | 'exileCards' | 'mainDeck' | 'battlefieldCards') => game.ids(game.seats[seatId - 1][name])
  const tokens = (seatId: number, name: string) => game.seats[seatId - 1].battlefieldCards.filter((card: any) => card.isToken && card.name === name)
  const kill = (id: string) => {
    const events: any[] = []
    destroyCreatureForRules(game.seats, game.state, findBattlefieldCard(game.seats, id), {}, events)
    game.trigger(events)
  }
  // A permanent of seat 1 put onto the battlefield as if it just entered without a cast, its enter triggers queued.
  const enter = (name: string, id: string, seatId = 1, event: any = {}) => {
    const card = game.put(seatId, name, id)
    game.trigger([{ type: 'permanent-entered', cardId: id, seatId, ownerSeatId: seatId, cardName: name, name, typeLine: card.type_line, sourceZone: 'hand', ...event }])
    return card
  }
  const choice = () => game.state.pendingKeywordChoice
  const offered = () => (choice()?.decision?.options ?? choice()?.options ?? []).map((option: any) => option.value ?? option.id)
  const step = (from: string, activeSeatId = 1) => advance(game, from, activeSeatId)
  const endTurn = () => {
    Object.assign(game.state, { step: 'cleanup', prioritySeatId: game.state.activeSeatId, attackers: [], blockers: [] })
    const advanced: any = advanceCombatStep(game.seats, game.state, getBattlefieldTriggeredAbilities)
    expect(advanced.ok, advanced.error).toBe(true)
  }
  const stacked = (sourceCardId: string) => game.state.stack.filter((item: any) => item.sourceCardId === sourceCardId).length
  return { ...game, mana, drain, cast, castRaw: game.cast, run, activate, act, find, seatOf, zone, tokens, kill, enter, choice, offered, step, endTurn, stacked,
    attack: (...ids: string[]) => attack(game, ...ids), attackAs: (seatId: number, ...ids: string[]) => attackAs(game, seatId, ...ids),
    runTo: (name: string) => runTo(game, name), dealCombatDamage: (name?: string) => dealCombatDamage(game, name), pass: (seatId: number) => pass(game, seatId) }
}

// Family table variant whose drain stops at `castOffer` decisions and queues triggers on answered choices,
// with a `castOffer(cardId, targets)` helper to cast the offered card (`sourceZone: 'effect'`) or decline (`null`).
export function castOfferTable(cards: Map<string, any>) {
  const game = familyTable(cards) as any
  game.drain = (answers: any[] = []) => {
    const queue = [...answers]
    for (let guard = 0; guard < 60 && (game.state.stack.length || game.state.pendingKeywordChoice); guard += 1) {
      const choice = game.state.pendingKeywordChoice
      if (!choice) { game.resolve(); continue }
      const decision = choice.decision ?? {}
      if (decision.type === 'castOffer') break
      const options = decision.options ?? []
      const next = queue.shift()
      const first = options[0]?.value ?? options[0]?.id
      const answer = Array.isArray(next) ? { values: next, cardIds: next }
        : { value: next ?? first ?? 'yes', ...(decision.type === 'chooseNumber' ? { number: Number(next) } : {}) }
      const answered: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, answer, getBattlefieldTriggeredAbilities)
      expect(answered.ok, answered.error).toBe(true)
    }
    expect(queue).toEqual([])
  }
  game.castOffer = (cardId: string | null, targets: any = {}) => {
    const choice = game.state.pendingKeywordChoice
    expect(choice?.decision?.type).toBe('castOffer')
    if (cardId === null) {
      const declined: any = resolvePendingKeywordChoice(game.seats, game.state, choice.chooserSeatId, { value: 'decline' }, getBattlefieldTriggeredAbilities)
      expect(declined.ok, declined.error).toBe(true)
      return declined
    }
    const card = game.seats.flatMap((seat: any) => [...seat.exileCards, ...seat.graveyardCards, ...seat.handCards, ...seat.mainDeck]).find((entry: any) => entry.id === cardId)
    const cast: any = castSpell(game.seats, game.state, choice.chooserSeatId, cardId, getCardSpellDefinition(card), targets, getBattlefieldTriggeredAbilities, { sourceZone: 'effect' })
    expect(cast.ok, cast.error).toBe(true)
    return cast
  }
  return game
}
